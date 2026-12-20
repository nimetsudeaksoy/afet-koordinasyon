"""
services/eslestirme/main.py  -  Eşleştirme servisi (Afet Yardım Koordinasyonu)

Bu servis başka servislerin koleksiyonlarına DOKUNMAZ; talep ve envanter
servislerini HTTP ile çağırır (servisler arası iletişim). Kendi koleksiyonu: assignments.

Çalıştırma (services/eslestirme klasöründe), talep (8001) ve envanter (8002) açıkken:
    pip install -r requirements.txt
    uvicorn main:app --port 8003
Deneme sayfası:  http://localhost:8003/docs

Akış (saga):
  POST /match                  talebi al -> yakın depo bul -> stok ayır (held)
                               -> talebi 'matched' yap -> atama kaydı (proposed)
                               Herhangi bir adım patlarsa yapılanlar geri alınır (telafi).
  POST /assignments/{id}/confirm   rezervasyonları onayla, talep 'in_progress'
  POST /assignments/{id}/cancel    rezervasyonları bırak, talep tekrar 'open'
"""
import os
from datetime import datetime, timezone
from typing import Optional

import httpx
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import MongoClient

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
TALEP_URL = os.getenv("TALEP_URL", "http://localhost:8001")
ENVANTER_URL = os.getenv("ENVANTER_URL", "http://localhost:8002")
DB_ADI = "afet_koordinasyon"

client = MongoClient(MONGO_URI)
db = client[DB_ADI]

app = FastAPI(title="Eşleştirme Servisi", version="0.1.0")


class EslestirIstegi(BaseModel):
    requestId: str
    maxDistanceKm: float = Field(default=100, gt=0, le=500)
    ttlMinutes: int = Field(default=15, ge=1, le=1440)


# ----------------------------------------------------------------------
# Yardımcılar
# ----------------------------------------------------------------------
def simdi() -> datetime:
    return datetime.now(timezone.utc)


def to_oid(deger: str) -> ObjectId:
    try:
        return ObjectId(deger)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=422, detail=f"Geçersiz id: {deger}")


def temizle(belge: dict) -> dict:
    cikti = {}
    for anahtar, deger in belge.items():
        if isinstance(deger, ObjectId):
            cikti[anahtar] = str(deger)
        elif isinstance(deger, datetime):
            cikti[anahtar] = deger.isoformat()
        else:
            cikti[anahtar] = deger
    return cikti


def cagir(metot: str, url: str, **kwargs) -> httpx.Response:
    """Başka bir servisi çağırır. Ulaşılamazsa 503 döner."""
    try:
        return httpx.request(metot, url, timeout=5.0, **kwargs)
    except httpx.RequestError:
        raise HTTPException(status_code=503, detail=f"Servise ulaşılamadı: {url}")


def rezervasyonlari_birak(rez_idleri: list) -> None:
    """Telafi: rezervasyonları bırakır. Tekrar çağrılması zararsızdır, hata yutulur."""
    for rid in rez_idleri:
        try:
            httpx.post(f"{ENVANTER_URL}/reservations/{rid}/release", timeout=5.0)
        except httpx.RequestError:
            pass


def talebi_aciga_al(talep_id: str) -> None:
    """Telafi: talebi matched -> open durumuna döndürür (en iyi çaba)."""
    try:
        httpx.patch(
            f"{TALEP_URL}/requests/{talep_id}/status", json={"status": "open"}, timeout=5.0
        )
    except httpx.RequestError:
        pass


# ----------------------------------------------------------------------
# Uçlar
# ----------------------------------------------------------------------
@app.get("/health")
def saglik():
    return {"service": "eslestirme", "status": "ok"}


@app.post("/match", status_code=201)
def esle(govde: EslestirIstegi):
    # 1) Talebi talep servisinden al
    r = cagir("GET", f"{TALEP_URL}/requests/{govde.requestId}")
    if r.status_code == 404:
        raise HTTPException(status_code=404, detail="Talep bulunamadı")
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Talep servisi hata verdi: {r.text}")
    talep = r.json()
    if talep["status"] != "open":
        raise HTTPException(
            status_code=409, detail=f"Talep eşleştirilemez (durum: {talep['status']})"
        )

    # 2) Envanter servisinden en yakın depoları al
    lon, lat = talep["location"]["coordinates"]
    r = cagir(
        "GET",
        f"{ENVANTER_URL}/warehouses/near",
        params={"lon": lon, "lat": lat, "maxDistanceKm": govde.maxDistanceKm, "limit": 5},
    )
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Envanter servisi hata verdi: {r.text}")
    depolar = r.json()

    # 3) Tüm kalemleri karşılayabilen en yakın depoyu seç
    secilen = None
    for depo in depolar:
        s = cagir(
            "GET", f"{ENVANTER_URL}/stock", params={"warehouseId": depo["_id"], "limit": 200}
        )
        if s.status_code != 200:
            continue
        boş = {x["product"]: x["available"] for x in s.json()}
        if all(boş.get(k["product"], 0) >= k["quantity"] for k in talep["items"]):
            secilen = depo
            break
    if secilen is None:
        raise HTTPException(
            status_code=409, detail="Yakındaki depolarda talebi karşılayacak yeterli stok yok"
        )

    # 4) Saga: stok ayır -> talebi matched yap -> atamayı kaydet. Hata olursa telafi.
    rezler: list = []
    talep_eslesti = False
    try:
        for kalem in talep["items"]:
            rr = cagir(
                "POST",
                f"{ENVANTER_URL}/reservations",
                json={
                    "requestId": govde.requestId,
                    "warehouseId": secilen["_id"],
                    "product": kalem["product"],
                    "quantity": kalem["quantity"],
                    "ttlMinutes": govde.ttlMinutes,
                },
            )
            if rr.status_code != 201:
                raise HTTPException(
                    status_code=409,
                    detail=f"'{kalem['product']}' ayrılamadı ({rr.text}). Önceki ayırmalar geri bırakıldı.",
                )
            rezler.append(rr.json()["id"])

        p = cagir(
            "PATCH",
            f"{TALEP_URL}/requests/{govde.requestId}/status",
            json={"status": "matched"},
        )
        if p.status_code != 200:
            raise HTTPException(
                status_code=409, detail=f"Talep durumu güncellenemedi ({p.text}). Stok geri bırakıldı."
            )
        talep_eslesti = True

        belge = {
            "requestId": to_oid(govde.requestId),
            "warehouseId": to_oid(secilen["_id"]),
            "status": "proposed",
            "createdAt": simdi(),
            "reservationIds": rezler,
            "items": [
                {"product": k["product"], "quantity": k["quantity"]} for k in talep["items"]
            ],
        }
        sonuc = db.assignments.insert_one(belge)
    except Exception:
        # Telafi adımları (ters sırayla): talebi aç, stoku bırak
        if talep_eslesti:
            talebi_aciga_al(govde.requestId)
        rezervasyonlari_birak(rezler)
        raise

    return {
        "assignmentId": str(sonuc.inserted_id),
        "warehouse": secilen["name"],
        "reservationIds": rezler,
        "status": "proposed",
        "note": f"Rezervasyonlar {govde.ttlMinutes} dakika geçerli, onaylanmazsa serbest kalır",
    }


@app.get("/assignments/{atama_id}")
def atama_getir(atama_id: str):
    belge = db.assignments.find_one({"_id": to_oid(atama_id)})
    if belge is None:
        raise HTTPException(status_code=404, detail="Atama bulunamadı")
    return temizle(belge)


@app.get("/assignments")
def atama_listele(status: Optional[str] = None, limit: int = Query(20, ge=1, le=100)):
    filtre = {"status": status} if status else {}
    return [temizle(b) for b in db.assignments.find(filtre).sort("createdAt", -1).limit(limit)]


@app.post("/assignments/{atama_id}/confirm")
def atama_onayla(atama_id: str):
    oid = to_oid(atama_id)
    # Atomik geçiş: aynı atama iki kez onaylanamaz
    atama = db.assignments.find_one_and_update(
        {"_id": oid, "status": "proposed"}, {"$set": {"status": "confirmed"}}
    )
    if atama is None:
        mevcut = db.assignments.find_one({"_id": oid})
        if mevcut is None:
            raise HTTPException(status_code=404, detail="Atama bulunamadı")
        raise HTTPException(
            status_code=409, detail=f"Atama onaylanamaz (durum: {mevcut['status']})"
        )

    talep_id = str(atama["requestId"])
    onaylanan: list = []
    try:
        for rid in atama["reservationIds"]:
            rr = cagir("POST", f"{ENVANTER_URL}/reservations/{rid}/confirm")
            if rr.status_code != 200:
                raise HTTPException(
                    status_code=409, detail=f"Rezervasyon onaylanamadı ({rr.text})"
                )
            onaylanan.append(rid)
    except Exception as hata:
        kalanlar = [r for r in atama["reservationIds"] if r not in onaylanan]
        rezervasyonlari_birak(kalanlar)
        talebi_aciga_al(talep_id)
        db.assignments.update_one(
            {"_id": oid},
            {"$set": {"status": "rolled_back", "note": "Onay sırasında hata, telafi yapıldı"}},
        )
        detay = getattr(hata, "detail", str(hata))
        if onaylanan:
            detay = f"{detay} | Dikkat: {len(onaylanan)} rezervasyon zaten onaylanmıştı (stok düşmüş), elle düzeltme gerekir"
        raise HTTPException(status_code=409, detail=detay)

    yanit = {"assignmentId": atama_id, "status": "confirmed"}
    p = cagir("PATCH", f"{TALEP_URL}/requests/{talep_id}/status", json={"status": "in_progress"})
    if p.status_code != 200:
        yanit["warning"] = "Stok onaylandı ama talep durumu in_progress yapılamadı"
    return yanit


@app.post("/assignments/{atama_id}/cancel")
def atama_iptal(atama_id: str):
    oid = to_oid(atama_id)
    atama = db.assignments.find_one_and_update(
        {"_id": oid, "status": "proposed"}, {"$set": {"status": "rolled_back"}}
    )
    if atama is None:
        mevcut = db.assignments.find_one({"_id": oid})
        if mevcut is None:
            raise HTTPException(status_code=404, detail="Atama bulunamadı")
        raise HTTPException(
            status_code=409,
            detail=f"Sadece 'proposed' atama iptal edilebilir (durum: {mevcut['status']})",
        )
    rezervasyonlari_birak(atama["reservationIds"])
    talebi_aciga_al(str(atama["requestId"]))
    return {"assignmentId": atama_id, "status": "rolled_back"}
