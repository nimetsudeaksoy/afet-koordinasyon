from datetime import datetime, timezone
from pymongo import MongoClient
import gridfs

db = MongoClient("mongodb://127.0.0.1:27017")["afet_koordinasyon"]
fs = gridfs.GridFS(db)

if db.attachments.count_documents({}) > 0:
    print("attachments zaten dolu, cikiliyor")
    raise SystemExit

talepler = list(db.requests.find({}, {"_id": 1}).limit(3))
dosyalar = [
    ("hasar_raporu.txt", "Hasar tespit raporu\nBolge: Izmir\nDurum: bina girisi kapali, 12 kisi su ve battaniye bekliyor.\n"),
    ("saha_notu.txt", "Saha notu\nYol kapali, araclar yan sokaktan giriyor.\nKoordinator ile telefonla gorusuldu.\n"),
    ("ihtiyac_listesi.txt", "Ihtiyac listesi\n50 su\n20 battaniye\n10 ilk yardim cantasi\n"),
]

son_id = None
for talep, (ad, metin) in zip(talepler, dosyalar):
    gid = fs.put(metin.encode("utf-8"), filename=ad, contentType="text/plain")
    db.attachments.insert_one({
        "requestId": talep["_id"],
        "filename": ad,
        "gridfsId": gid,
        "uploadedAt": datetime.now(timezone.utc),
        "contentType": "text/plain",
    })
    son_id = gid

print("attachments:", db.attachments.count_documents({}))
print("fs.files:", db.fs.files.count_documents({}))
print("fs.chunks:", db.fs.chunks.count_documents({}))
print("geri okuma:", fs.get(son_id).read().decode("utf-8").replace("\n", " | "))