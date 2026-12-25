// Kullanıcı tanımlı fonksiyon ($function) - öncelik etiketi
print("--- Öncelik etiketine göre talepler (kullanıcı tanımlı fonksiyon) ---");
printjson(db.requests.aggregate([
  { $addFields: {
      oncelikEtiketi: {
        $function: {
          body: function (skor, aciliyet) {
            if (skor >= 55 || aciliyet >= 9) return "KRİTİK";
            if (skor >= 40) return "YÜKSEK";
            return "NORMAL";
          },
          args: ["$priorityScore", "$urgency"],
          lang: "js"
        }
      }
  } },
  { $group: { _id: "$oncelikEtiketi", talepSayisi: { $sum: 1 }, toplamKisi: { $sum: "$peopleCount" } } },
  { $sort: { talepSayisi: -1 } }
]).toArray());