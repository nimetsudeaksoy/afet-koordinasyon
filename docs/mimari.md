\# 6 Katmanlı SOA Mimarisi



```mermaid

flowchart TB

&#x20; subgraph K5\["5. Tüketici Katmanı"]

&#x20;   UI\["Vue 3 ön yüz (5173)"]

&#x20; end

&#x20; subgraph K6\["6. Entegrasyon Katmanı"]

&#x20;   GW\["Node.js Gateway (3000): REST, gRPC ve SOAP istemcisi"]

&#x20;   AFAD\["Hazır API: AFAD deprem servisi"]

&#x20; end

&#x20; subgraph K4\["4. İş Süreci Katmanı"]

&#x20;   ES\["Eşleştirme servisi (8003): talep, rezervasyon, atama, onay (saga)"]

&#x20; end

&#x20; subgraph K3\["3. Servis Katmanı"]

&#x20;   TS\["Talep (REST 8001)"]

&#x20;   EN\["Envanter (REST 8002, gRPC 50051)"]

&#x20;   BS\["Bildirim (SOAP 8004)"]

&#x20; end

&#x20; subgraph K2\["2. Servis Bileşenleri Katmanı"]

&#x20;   BL\["FastAPI uç işleyicileri, öncelik skoru, rezervasyon mantığı, SOAP işlemleri"]

&#x20; end

&#x20; subgraph K1\["1. Operasyonel Katman"]

&#x20;   DB\[("MongoDB: 20 koleksiyon")]

&#x20; end

&#x20; UI --> GW

&#x20; GW --> AFAD

&#x20; GW --> ES

&#x20; GW --> TS

&#x20; GW --> EN

&#x20; GW --> BS

&#x20; ES --> TS

&#x20; ES --> EN

&#x20; TS --> BL

&#x20; EN --> BL

&#x20; BS --> BL

&#x20; BL --> DB

```



\## Katmanlar



| Katman | Bu projedeki karşılığı |

|---|---|

| 1. Operasyonel | MongoDB veritabanı, her servis kendi koleksiyonlarına yetkili kullanıcıyla bağlanır |

| 2. Servis bileşenleri | Servislerin iç kodu: uç işleyicileri, öncelik skoru hesabı, atomik rezervasyon |

| 3. Servisler | Sözleşmeleri belli üç servis: Talep (REST), Envanter (REST ve gRPC, `proto/envanter.proto`), Bildirim (SOAP, `bildirim.wsdl`) |

| 4. İş süreci | Eşleştirme: talebi al, depo bul, stok rezerve et, atama oluştur, onayla. Hata olursa telafi (rezervasyonu geri bırak) |

| 5. Tüketici | Vue 3 arayüzü |

| 6. Entegrasyon | Gateway: protokoller arası köprü (REST'ten gRPC ve SOAP'a), önbellekli dış API (AFAD) |



\## İletişim protokolleri



\- \*\*REST:\*\* ön yüz, gateway ve servisler arası

\- \*\*gRPC:\*\* gateway ile envanter arası (stok listeleme, rezervasyon)

\- \*\*SOAP:\*\* gateway ile bildirim servisi arası (bildirim gönderme ve listeleme)

\- \*\*Hazır API:\*\* AFAD deprem servisi, 60 sn önbellek

