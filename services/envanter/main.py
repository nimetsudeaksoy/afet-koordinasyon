"""
services/envanter/main.py  -  Envanter servisi (Afet Yardım Koordinasyonu)

Çalıştırma (services/envanter klasöründe):
    pip install -r requirements.txt
    uvicorn main:app --port 8002
Deneme sayfası:  http://localhost:8002/docs

Rezervasyon akışı (saga):
    1) POST /reservations              -> stoktan geçici ayırır (status: held)
    2) POST /reservations/{id}/confirm -> kalıcı düşer, stok hareketi yazar (confirmed)
    3) POST /reservations/{id}/release -> telafi: ayrılan stoku geri bırakır (released)
    Süresi dolan held rezervasyonlar otomatik released yapılır (release_expired).

ÖNEMLİ: reservations.expiresAt üzerindeki TTL index'in 'expireAfterSeconds' değeri
bekleme süresi olarak 86400 (1 gün) olmalı. Açıklama dosyanın sonunda.
"""
import os
from datetime import datetime, timedelta, timezone
from typing import Optional

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import MongoClient, ReturnDocument

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
DB_ADI = "afet_koordinasyon"

client = MongoClient(MONGO_URI)
db = client[DB_ADI]

app = FastAPI(title="Envanter Servisi", version="0.1.0")


# ----------------------------------------------------------------------
# İstek gövdeleri
# ----------------------------------------------------------------------
class DepoEkle(BaseModel):
    name: str = Field(min_length=1)
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    capacity: int = Field(ge=0)
    regionId: str


class StokEkle(BaseModel):
    warehouseId: str
    product: str = Field(min_length=1)
    quantity: int = Field(ge=1)


class RezervasyonOlustur(BaseModel):
    requestId: str
    warehouseId: str
    product: str = Field(min_length=1)
    quantity: int = Field(ge=1)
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


def release_expired(limit: int = 100) -> int:
    """Süresi dolmuş 'held' rezervasyonları bırakır ve stoku geri açar.
    Durum geçişi atomik yapıldığı için aynı rezervasyon iki kez bırakılmaz."""
    sayac = 0
    for _ in range(limit):
        rez = db.reservations.find_one_and_update(
            {"status": "held", "expiresAt": {"$lt": simdi()}},
            {"$set": {"status": "released"}},
        )
        if rez is None:
            break
        db.stock_items.update_one(
            {"_id": rez["stockItemId"]},
            {"$inc": {"reservedQuantity": -rez["quantity"]}},
        )
        sayac += 1
    return sayac


def stok_serilestir(belge: dict) -> dict:
    cikti = temizle(belge)
    cikti["available"] = belge["quantity"] - belge["reservedQuantity"]
    return cikti


# ----------------------------------------------------------------------
# Genel uçlar
# ----------------------------------------------------------------------
@app.get("/health")
def saglik():
    return {"service": "envanter", "status": "ok"}


@app.post("/maintenance/release-expired")
def suresi_dolanlari_birak():
    return {"released": release_expired()}


# ----------------------------------------------------------------------
# Depolar
# ----------------------------------------------------------------------
@app.post("/warehouses", status_code=201)
def depo_ekle(govde: DepoEkle):
    belge = {
        "name": govde.name,
        "location": {"type": "Point", "coordinates": [govde.lon, govde.lat]},
        "capacity": govde.capacity,
        "regionId": to_oid(govde.regionId),
    }
    sonuc = db.warehouses.insert_one(belge)
    return {"id": str(sonuc.inserted_id)}


@app.get("/warehouses/near")
def yakin_depolar(
    lon: float = Query(ge=-180, le=180),
    lat: float = Query(ge=-90, le=90),
    maxDistanceKm: float = Query(50, gt=0, le=500),
    limit: int = Query(5, ge=1, le=50),
):
    imlec = db.warehouses.find(
        {
            "location": {
                "$near": {
                    "$geometry": {"type": "Point", "coordinates": [lon, lat]},
                    "$maxDistance": maxDistanceKm * 1000,
                }
            }
        }
    ).limit(limit)
    return [temizle(d) for d in imlec]


# ----------------------------------------------------------------------
# Stok
# ----------------------------------------------------------------------
@app.post("/stock", status_code=201)
def stok_ekle(govde: StokEkle):
    depo_id = to_oid(govde.warehouseId)
    if db.warehouses.count_documents({"_id": depo_id}, limit=1) == 0:
        raise HTTPException(status_code=404, detail="Depo bulunamadı")

    stok = db.stock_items.find_one_and_update(
        {"warehouseId": depo_id, "product": govde.product},
        {
            "$inc": {"quantity": govde.quantity},
            "$setOnInsert": {"reservedQuantity": 0},
        },
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    db.stock_movements.insert_one(
        {
            "stockItemId": stok["_id"],
            "type": "in",
            "quantity": govde.quantity,
            "at": simdi(),
        }
    )
    return stok_serilestir(stok)


@app.get("/stock")
def stok_listele(
    warehouseId: Optional[str] = None,
    product: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
):
    release_expired()  # listelemeden önce süresi dolanları bırak
    filtre: dict = {}
    if warehouseId:
        filtre["warehouseId"] = to_oid(warehouseId)
    if product:
        filtre["product"] = product
    return [stok_serilestir(d) for d in db.stock_items.find(filtre).limit(limit)]


# ----------------------------------------------------------------------
# Rezervasyon (saga adımları)
# ----------------------------------------------------------------------
@app.post("/reservations", status_code=201)
def rezervasyon_olustur(govde: RezervasyonOlustur):
    talep_id = to_oid(govde.requestId)
    depo_id = to_oid(govde.warehouseId)
    release_expired()

    stok = db.stock_items.find_one({"warehouseId": depo_id, "product": govde.product})
    if stok is None:
        raise HTTPException(status_code=404, detail="Bu depoda bu ürün yok")

    # Atomik ayırma: yeterli boş stok varsa tek işlemde reservedQuantity artar.
    # İki istek aynı anda gelse bile toplamda stoktan fazlası ayrılamaz.
    ayrildi = db.stock_items.update_one(
        {
            "_id": stok["_id"],
            "$expr": {
                "$gte": [{"$subtract": ["$quantity", "$reservedQuantity"]}, govde.quantity]
            },
        },
        {"$inc": {"reservedQuantity": govde.quantity}},
    )
    if ayrildi.modified_count == 0:
        raise HTTPException(status_code=409, detail="Yeterli boş stok yok")

    belge = {
        "requestId": talep_id,
        "stockItemId": stok["_id"],
        "quantity": govde.quantity,
        "status": "held",
        "expiresAt": simdi() + timedelta(minutes=govde.ttlMinutes),
    }
    try:
        sonuc = db.reservations.insert_one(belge)
    except Exception:
        # Telafi: rezervasyon kaydı yazılamadıysa ayrılan stoku geri bırak
        db.stock_items.update_one(
            {"_id": stok["_id"]}, {"$inc": {"reservedQuantity": -govde.quantity}}
        )
        raise HTTPException(status_code=500, detail="Rezervasyon kaydedilemedi, stok geri bırakıldı")

    return {"id": str(sonuc.inserted_id), "expiresAt": belge["expiresAt"].isoformat()}


@app.get("/reservations/{rez_id}")
def rezervasyon_getir(rez_id: str):
    belge = db.reservations.find_one({"_id": to_oid(rez_id)})
    if belge is None:
        raise HTTPException(status_code=404, detail="Rezervasyon bulunamadı")
    return temizle(belge)


@app.post("/reservations/{rez_id}/confirm")
def rezervasyon_onayla(rez_id: str):
    oid = to_oid(rez_id)
    # Sadece süresi dolmamış held rezervasyon onaylanabilir (atomik geçiş)
    rez = db.reservations.find_one_and_update(
        {"_id": oid, "status": "held", "expiresAt": {"$gte": simdi()}},
        {"$set": {"status": "confirmed"}},
    )
    if rez is None:
        mevcut = db.reservations.find_one({"_id": oid})
        if mevcut is None:
            raise HTTPException(status_code=404, detail="Rezervasyon bulunamadı")
        raise HTTPException(
            status_code=409,
            detail=f"Rezervasyon onaylanamaz (durum: {mevcut['status']}, süresi dolmuş olabilir)",
        )

    # Stok kalıcı olarak düşer: hem toplam hem ayrılan miktar azalır
    db.stock_items.update_one(
        {"_id": rez["stockItemId"]},
        {"$inc": {"quantity": -rez["quantity"], "reservedQuantity": -rez["quantity"]}},
    )
    db.stock_movements.insert_one(
        {
            "stockItemId": rez["stockItemId"],
            "type": "out",
            "quantity": rez["quantity"],
            "at": simdi(),
        }
    )
    return {"id": rez_id, "status": "confirmed"}


@app.post("/reservations/{rez_id}/release")
def rezervasyon_birak(rez_id: str):
    """Telafi adımı. Tekrar çağrılırsa zararsızdır (idempotent)."""
    oid = to_oid(rez_id)
    rez = db.reservations.find_one_and_update(
        {"_id": oid, "status": "held"},
        {"$set": {"status": "released"}},
    )
    if rez is not None:
        db.stock_items.update_one(
            {"_id": rez["stockItemId"]},
            {"$inc": {"reservedQuantity": -rez["quantity"]}},
        )
        return {"id": rez_id, "status": "released"}

    mevcut = db.reservations.find_one({"_id": oid})
    if mevcut is None:
        raise HTTPException(status_code=404, detail="Rezervasyon bulunamadı")
    if mevcut["status"] == "released":
        return {"id": rez_id, "status": "released"}
    raise HTTPException(status_code=409, detail="Onaylanmış rezervasyon geri bırakılamaz")


# ----------------------------------------------------------------------
# TTL index notu
# ----------------------------------------------------------------------
# MongoDB, TTL index'i süresi dolan belgeyi SİLER ama stoktaki reservedQuantity'yi
# geri açmaz. Index 'expireAfterSeconds: 0' ise belge dolduğu dakika içinde silinir
# ve ayrılan stok sonsuza kadar kilitli kalır. Bu yüzden önce uygulama
# (release_expired) süresi dolanları bırakır, TTL ise bir gün sonra çöp temizliği yapar.
# Mevcut index'i güncellemek için mongosh'ta:
#   use afet_koordinasyon
#   db.runCommand({ collMod: "reservations",
#                   index: { keyPattern: { expiresAt: 1 }, expireAfterSeconds: 86400 } })
