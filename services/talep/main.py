"""

services/talep/main.py  -  Talep servisi (Afet Yardım Koordinasyonu)

Çalıştırma (services/talep klasöründe):
    pip install -r requirements.txt
    uvicorn main:app --reload --port 8001
Otomatik dokümantasyon / deneme sayfası:  http://localhost:8001/docs

Ortam değişkenleri (hepsi isteğe bağlı):
    MONGO_URI  varsayılan: mongodb://localhost:27017
               Yetkilendirme açıksa: mongodb://svc_talep:SIFRE@localhost:27017/afet_koordinasyon
"""
import os
from datetime import datetime, timezone
from typing import List, Literal, Optional

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import MongoClient, ReturnDocument

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
DB_ADI = "afet_koordinasyon"

client = MongoClient(MONGO_URI)
db = client[DB_ADI]

app = FastAPI(title="Talep Servisi", version="0.1.0")

Durum = Literal["open", "matched", "in_progress", "delivered", "closed", "cancelled"]

# Hangi durumdan hangisine geçilebilir
GECISLER = {
    "open": {"matched", "cancelled"},
    "matched": {"in_progress", "open", "cancelled"},
    "in_progress": {"delivered", "cancelled"},
    "delivered": {"closed"},
    "closed": set(),
    "cancelled": set(),
}


# ----------------------------------------------------------------------
# Veri modelleri (istek gövdeleri)
# ----------------------------------------------------------------------
class Kalem(BaseModel):
    product: str = Field(min_length=1)
    quantity: int = Field(ge=1)
    unit: Optional[str] = None


class Iletisim(BaseModel):
    name: str = Field(min_length=1)
    phone: str = Field(min_length=5)


class TalepOlustur(BaseModel):
    regionId: str
    lon: float = Field(ge=-180, le=180, description="Boylam")
    lat: float = Field(ge=-90, le=90, description="Enlem")
    items: List[Kalem] = Field(min_length=1)
    contact: Iletisim
    urgency: int = Field(ge=1, le=10, description="Aciliyet (1-10)")
    peopleCount: int = Field(ge=1, description="Etkilenen kişi sayısı")


class DurumDegistir(BaseModel):
    status: Durum


# ----------------------------------------------------------------------
# Yardımcı fonksiyonlar
# ----------------------------------------------------------------------
def to_oid(deger: str) -> ObjectId:
    try:
        return ObjectId(deger)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=422, detail=f"Geçersiz id: {deger}")


def temizle(belge: dict) -> dict:
    """ObjectId ve datetime alanlarını JSON'a uygun metne çevirir."""
    cikti = {}
    for anahtar, deger in belge.items():
        if isinstance(deger, ObjectId):
            cikti[anahtar] = str(deger)
        elif isinstance(deger, datetime):
            cikti[anahtar] = deger.isoformat()
        else:
            cikti[anahtar] = deger
    return cikti


def oncelik_skoru(urgency: int, people_count: int, bekleme_saat: float = 0.0) -> float:
    """0-100 arası öncelik skoru. Ağırlıklar priority_rules koleksiyonundan okunur."""
    kural = db.priority_rules.find_one({"active": True})
    w = kural["weights"] if kural else {"urgency": 0.5, "peopleCount": 0.3, "waitTime": 0.2}
    aciliyet = urgency / 10
    kisi = min(people_count / 50, 1.0)       # 50+ kişi tavan kabul edilir
    bekleme = min(bekleme_saat / 24, 1.0)    # 24+ saat bekleme tavan kabul edilir
    skor = 100 * (aciliyet * w["urgency"] + kisi * w["peopleCount"] + bekleme * w["waitTime"])
    return round(min(skor, 100.0), 2)


# ----------------------------------------------------------------------
# Uçlar
# ----------------------------------------------------------------------
@app.get("/health")
def saglik():
    return {"service": "talep", "status": "ok"}


@app.post("/requests", status_code=201)
def talep_olustur(govde: TalepOlustur):
    bolge_id = to_oid(govde.regionId)
    if db.regions.count_documents({"_id": bolge_id}, limit=1) == 0:
        raise HTTPException(status_code=404, detail="Bölge bulunamadı")

    simdi = datetime.now(timezone.utc)
    belge = {
        "regionId": bolge_id,
        "location": {"type": "Point", "coordinates": [govde.lon, govde.lat]},
        "status": "open",
        "priorityScore": oncelik_skoru(govde.urgency, govde.peopleCount),
        "urgency": govde.urgency,
        "peopleCount": govde.peopleCount,
        "items": [k.model_dump(exclude_none=True) for k in govde.items],
        "contact": govde.contact.model_dump(),
        "createdAt": simdi,
    }
    sonuc = db.requests.insert_one(belge)
    db.request_status_history.insert_one(
        {"requestId": sonuc.inserted_id, "toStatus": "open", "changedAt": simdi}
    )
    return {"id": str(sonuc.inserted_id), "priorityScore": belge["priorityScore"]}


@app.get("/requests/{talep_id}")
def talep_getir(talep_id: str):
    belge = db.requests.find_one({"_id": to_oid(talep_id)})
    if belge is None:
        raise HTTPException(status_code=404, detail="Talep bulunamadı")
    return temizle(belge)


@app.get("/requests")
def talep_listele(
    status: Optional[Durum] = None,
    near: Optional[str] = Query(None, description="boylam,enlem  (örn. 27.14,38.42)"),
    maxDistanceKm: float = Query(10, gt=0, le=500),
    limit: int = Query(20, ge=1, le=100),
):
    filtre: dict = {}
    if status:
        filtre["status"] = status

    if near:
        try:
            lon_s, lat_s = near.split(",")
            lon, lat = float(lon_s), float(lat_s)
        except ValueError:
            raise HTTPException(status_code=422, detail="near biçimi: boylam,enlem")
        # $near sonuçları zaten yakından uzağa sıralar (2dsphere index kullanır)
        filtre["location"] = {
            "$near": {
                "$geometry": {"type": "Point", "coordinates": [lon, lat]},
                "$maxDistance": maxDistanceKm * 1000,
            }
        }
        imlec = db.requests.find(filtre).limit(limit)
    else:
        imlec = db.requests.find(filtre).sort("priorityScore", -1).limit(limit)

    return [temizle(b) for b in imlec]


@app.patch("/requests/{talep_id}/status")
def durum_degistir(talep_id: str, govde: DurumDegistir):
    oid = to_oid(talep_id)
    mevcut = db.requests.find_one({"_id": oid}, {"status": 1})
    if mevcut is None:
        raise HTTPException(status_code=404, detail="Talep bulunamadı")

    eski, yeni = mevcut["status"], govde.status
    if yeni not in GECISLER.get(eski, set()):
        raise HTTPException(
            status_code=409,
            detail=f"'{eski}' durumundan '{yeni}' durumuna geçilemez",
        )

    # Filtreye eski durumu da koyarak iki isteğin çakışmasını önlüyoruz
    guncel = db.requests.find_one_and_update(
        {"_id": oid, "status": eski},
        {"$set": {"status": yeni}},
        return_document=ReturnDocument.AFTER,
    )
    if guncel is None:
        raise HTTPException(status_code=409, detail="Talep bu arada başka bir istekle değiştirildi")

    db.request_status_history.insert_one(
        {
            "requestId": oid,
            "fromStatus": eski,
            "toStatus": yeni,
            "changedAt": datetime.now(timezone.utc),
        }
    )
    return {"id": talep_id, "status": yeni}

@app.delete("/requests/{request_id}")
def talep_sil(request_id: str):
    try:
        oid = ObjectId(request_id)
    except InvalidId:
        raise HTTPException(status_code=422, detail="Geçersiz id")
    talep = db.requests.find_one({"_id": oid})
    if not talep:
        raise HTTPException(status_code=404, detail="Talep bulunamadı")
    if talep["status"] not in ("open", "cancelled"):
        raise HTTPException(status_code=409, detail="Sadece open veya cancelled talepler silinebilir")
    db.request_status_history.delete_many({"requestId": oid})
    db.requests.delete_one({"_id": oid})
    return {"silindi": request_id}
