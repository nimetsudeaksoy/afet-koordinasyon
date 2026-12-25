# 6 Katmanlı SOA Mimarisi

```mermaid
flowchart TB
L5["5. Tüketici Katmanı: Vue 3 ön yüz (5173)"]
L6["6. Entegrasyon Katmanı: Node.js Gateway (3000)"]
L4["4. İş Süreci Katmanı: Eşleştirme servisi (8003), saga"]
L3["3. Servis Katmanı: Talep (8001), Envanter (8002, gRPC 50051), Bildirim (SOAP 8004)"]
L2["2. Servis Bileşenleri Katmanı: uç işleyicileri, öncelik skoru, rezervasyon mantığı"]
L1[("1. Operasyonel Katman: MongoDB, 20 koleksiyon")]
AFAD["Hazır API: AFAD deprem servisi"]
L5 -->|REST| L6
L6 -->|REST| L4
L4 -->|REST| L3
L6 -->|REST, gRPC, SOAP| L3
L3 --> L2
L2 --> L1
L6 -->|REST| AFAD
```

## Katmanlar

| Katman | Bu projedeki karşılığı |
|---|---|
| 1. Operasyonel | MongoDB veritabanı, her servis kendi koleksiyonlarına yetkili kullanıcıyla bağlanır |
| 2. Servis bileşenleri | Servislerin iç kodu: uç işleyicileri, öncelik skoru hesabı, atomik rezervasyon |
| 3. Servisler | Sözleşmeleri belli üç servis: Talep (REST), Envanter (REST ve gRPC, `proto/envanter.proto`), Bildirim (SOAP, `bildirim.wsdl`) |
| 4. İş süreci | Eşleştirme: talebi al, depo bul, stok rezerve et, atama oluştur, onayla. Hata olursa telafi (rezervasyonu geri bırak) |
| 5. Tüketici | Vue 3 arayüzü |
| 6. Entegrasyon | Gateway: protokoller arası köprü (REST'ten gRPC ve SOAP'a), önbellekli dış API (AFAD) |

## İletişim protokolleri

- **REST:** ön yüz, gateway ve servisler arası
- **gRPC:** gateway ile envanter arası (stok listeleme, rezervasyon)
- **SOAP:** gateway ile bildirim servisi arası (bildirim gönderme ve listeleme)
- **Hazır API:** AFAD deprem servisi, 60 sn önbellek

