\# 6 Katmanlı SOA Mimarisi



```mermaid

flowchart TB

subgraph K5\["5. Tüketici Katmanı"]

UI\["Vue 3 ön yüz (5173)"]

end

subgraph K6\["6. Entegrasyon Katmanı"]

GW\["Node.js Gateway (3000): REST, gRPC ve SOAP istemcisi"]

end

subgraph K4\["4. İş Süreci Katmanı"]

ES\["Eşleştirme servisi (8003): talep, rezervasyon, atama, onay (saga)"]

end

subgraph K3\["3. Servis Katmanı"]

TS\["Talep (REST 8001)"]

EN\["Envanter (REST 8002, gRPC 50051)"]

BS\["Bildirim (SOAP 8004)"]

end

subgraph K2\["2. Servis Bileşenleri Katmanı"]

BL\["Uç işleyicileri, öncelik skoru, rezervasyon mantığı, SOAP işlemleri"]

end

subgraph K1\["1. Operasyonel Katman"]

DB\[("MongoDB: 20 koleksiyon")]

end

K5 --> K6

K6 --> K4

K4 --> K3

K3 --> K2

K2 --> K1

AFAD("Hazır API: AFAD deprem servisi")

K6 --> AFAD

```



Gateway, eşleştirme dışındaki işlemler için Talep, Envanter ve Bildirim servislerine de doğrudan erişir.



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

