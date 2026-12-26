# afet-koordinasyon

\# Afet Yardım Koordinasyonu



Afet bölgelerinden gelen yardım taleplerini toplayan, depolardaki stokla eşleştiren ve gönüllü/araç atamalarını yöneten servis odaklı (SOA) bir platform. Aynı proje hem \*\*Veritabanı\*\* (MongoDB) hem \*\*Servis Odaklı Mimari\*\* dersi için hazırlanmıştır.



\## Mimari



| Servis | Teknoloji | Port | Protokol |

|---|---|---|---|

| Talep | Python, FastAPI | 8001 | REST |

| Envanter | Python, FastAPI | 8002 | REST |

| Envanter (gRPC) | Python, grpcio | 50051 | gRPC |

| Eşleştirme | Python, FastAPI | 8003 | REST (saga) |

| Bildirim | Node.js, soap | 8004 | SOAP |

| Gateway | Node.js, Express | 3000 | REST, gRPC ve SOAP istemcisi |

| Ön yüz | Vue 3, Vite | 5173 | HTTP |



Gateway ayrıca hazır bir dış API kullanır: AFAD deprem servisi (`/api/depremler`).



Eşleştirme servisi saga/telafi yaklaşımıyla çalışır: stok rezerve edilir, talep güncellenir, hata olursa rezervasyon geri bırakılır.



\## Kurulum ve çalıştırma



Gereksinimler: MongoDB (27017), Python 3, Node.js.



1\. Veritabanı: `mongosh --file db\\kurulum.js`

2\. Talep: `cd services\\talep` ve `pip install -r requirements.txt`, ardından `uvicorn main:app --port 8001`

3\. Envanter: `cd services\\envanter`, ardından `uvicorn main:app --port 8002`

4\. Envanter gRPC: aynı klasörde önce stub üret: `python -m grpc\_tools.protoc -I ..\\..\\proto --python\_out=. --grpc\_python\_out=. ..\\..\\proto\\envanter.proto`, ardından `python grpc\_server.py`

5\. Eşleştirme: `cd services\\eslestirme`, ardından `uvicorn main:app --port 8003`

6\. Bildirim: `cd services\\bildirim`, `npm install`, ardından `node server.js`

7\. Gateway: `cd gateway`, `npm install`, ardından `node server.js`

8\. Ön yüz: `cd frontend`, `npm install`, ardından `npm run dev`, tarayıcıda http://localhost:5173



\## Veritabanı çalışmaları (MongoDB)



\- `db/kurulum.js`: 20 koleksiyon (`$jsonSchema` doğrulama), indeksler (bileşik, 2dsphere, TTL), zaman serisi koleksiyonu, roller ve servis kullanıcıları

\- `db/sorgular.js`: aggregation sorguları (`$group`, `$unwind`, `$lookup`)

\- `db/fonksiyon.js`: kullanıcı tanımlı fonksiyon (`$function`)

\- `db/veri\_uret.js`: 5000 test talebi üretir

\- Sorgu performansı: `status + priorityScore` indeksi ile `explain()` karşılaştırması (indekssiz COLLSCAN 5005 belge, indeksli IXSCAN 559 belge)

\- Yetkilendirme: her servis kendi koleksiyonuna yetkili kullanıcıyla bağlanır, örneğin `svc\_talep` `stock\_items` koleksiyonuna yazamaz

\- CRUD: talep oluşturma, okuma, durum güncelleme ve `DELETE /requests/{id}`

## Hızlı başlatma (Windows)

MongoDB çalışırken `baslat.bat` dosyasına çift tıklamak, yedi servisin hepsini ayrı pencerelerde başlatır. Önce her klasörde bağımlılıklar kurulmuş olmalıdır (`pip install -r requirements.txt`, `npm install`).

## Örnek veri

`db/veri_uret.js` (5000 talep) ve `db/veri_uret_diger.js` (kullanıcı, gönüllü, depo, stok, araç, görev, bildirim vb.) örnek veri üretir.

