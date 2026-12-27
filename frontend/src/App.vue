<script setup>
import { ref, reactive, onMounted, watch } from 'vue'

const API = 'http://localhost:3000/api'
const sekmeler = [
  ['talepler', 'Talepler'],
  ['atamalar', 'Atamalar'],
  ['stok', 'Stok'],
  ['depremler', 'Depremler'],
  ['bildirimler', 'Bildirimler'],
]
const sekme = ref('talepler')
const mesaj = ref(null)
const saglik = ref({})
const talepler = ref([])
const atamalar = ref([])
const stok = ref([])
const depremler = ref([])
const bildirimler = ref([])
const filtre = ref('')
const konum = reactive({ lat: 38.42, lon: 27.14 })
const yeni = reactive({
  regionId: '6b1be93400b2e2d76abbb22d', lon: 27.14, lat: 38.42,
  product: 'su', quantity: 50, name: 'Ayşe Yılmaz', phone: '05550000000',
  urgency: 5, peopleCount: 10,
})

const kisa = (id) => (id ? String(id).slice(-6) : '')

async function istek(yol, secenek = {}) {
  const r = await fetch(API + yol, { headers: { 'Content-Type': 'application/json' }, ...secenek })
  const veri = await r.json().catch(() => ({}))
  if (!r.ok) {
    const d = veri.detail
    throw new Error(typeof d === 'string' ? d : d ? JSON.stringify(d) : `Hata ${r.status}`)
  }
  return veri
}
function bildir(tip, metin) {
  mesaj.value = { tip, metin }
  setTimeout(() => { if (mesaj.value && mesaj.value.metin === metin) mesaj.value = null }, 6000)
}
async function calistir(is) {
  try { await is() } catch (e) { bildir('hata', e.message) }
}

const yukleSaglik = () => calistir(async () => { saglik.value = await istek('/health') })
const yukleTalepler = () => calistir(async () => {
  const q = new URLSearchParams({ limit: 50 })
  if (filtre.value) q.set('status', filtre.value)
  talepler.value = await istek('/requests?' + q)
})
const yukleAtamalar = () => calistir(async () => { atamalar.value = await istek('/assignments?limit=50') })
const yukleStok = () => calistir(async () => { stok.value = (await istek('/stock')).stok.sort((a, b) => b.reservedQuantity - a.reservedQuantity) })
const yukleDepremler = () => calistir(async () => {
  const q = new URLSearchParams({ lat: konum.lat, lon: konum.lon, limit: 20 })
  depremler.value = (await istek('/depremler?' + q)).depremler
})
const yukleBildirimler = () => calistir(async () => { bildirimler.value = (await istek('/notifications')).bildirimler })

function yukle() {
  yukleSaglik()
  if (sekme.value === 'talepler') yukleTalepler()
  if (sekme.value === 'atamalar') yukleAtamalar()
  if (sekme.value === 'stok') yukleStok()
  if (sekme.value === 'depremler') yukleDepremler()
  if (sekme.value === 'bildirimler') yukleBildirimler()
}
onMounted(yukle)
watch(sekme, yukle)
watch(filtre, yukleTalepler)

const talepOlustur = () => calistir(async () => {
  const s = await istek('/requests', {
    method: 'POST',
    body: JSON.stringify({
      regionId: yeni.regionId, lon: Number(yeni.lon), lat: Number(yeni.lat),
      items: [{ product: yeni.product, quantity: Number(yeni.quantity) }],
      contact: { name: yeni.name, phone: yeni.phone },
      urgency: Number(yeni.urgency), peopleCount: Number(yeni.peopleCount),
    }),
  })
  bildir('tamam', `Talep oluşturuldu (öncelik skoru: ${s.priorityScore})`)
  yukleTalepler()
})
const esle = (id) => calistir(async () => {
  const s = await istek('/match', { method: 'POST', body: JSON.stringify({ requestId: id }) })
  bildir('tamam', `Eşleşti: ${s.warehouse}. Rezervasyon geçici, atamayı onaylayın.`)
  yukleTalepler()
})
const onayla = (id) => calistir(async () => {
  const s = await istek(`/assignments/${id}/confirm`, { method: 'POST' })
  const b = s.bildirim ? ` Bildirim (SOAP): ${s.bildirim.status}` : ''
  bildir('tamam', 'Atama onaylandı.' + b)
  yukleAtamalar()
})
const iptal = (id) => calistir(async () => {
  await istek(`/assignments/${id}/cancel`, { method: 'POST' })
  bildir('tamam', 'Atama iptal edildi, stok geri bırakıldı.')
  yukleAtamalar()
})
const sil = (id) => calistir(async () => {
  if (!confirm('Bu talep silinsin mi?')) return
  await istek(`/requests/${id}`, { method: 'DELETE' })
  bildir('tamam', 'Talep silindi.')
  yukleTalepler()
})
</script>

<template>
  <header>
    <h1>Afet Yardım Koordinasyonu</h1>
    <div class="saglik">
      <span v-for="(d, ad) in saglik" :key="ad" :class="['nokta', d === 'ok' ? 'ok' : 'kapali']">
        {{ ad }}
      </span>
    </div>
  </header>

  <nav>
    <button v-for="[k, ad] in sekmeler" :key="k" :class="{ aktif: sekme === k }" @click="sekme = k">
      {{ ad }}
    </button>
    <button class="yenile" @click="yukle">Yenile</button>
  </nav>

  <p v-if="mesaj" :class="['mesaj', mesaj.tip]">{{ mesaj.metin }}</p>

  <main>
    <section v-if="sekme === 'talepler'">
      <form class="kart form" @submit.prevent="talepOlustur">
        <h2>Yeni talep</h2>
        <label>Bölge id <input v-model="yeni.regionId" required /></label>
        <label>Boylam <input v-model="yeni.lon" type="number" step="any" required /></label>
        <label>Enlem <input v-model="yeni.lat" type="number" step="any" required /></label>
        <label>Ürün <input v-model="yeni.product" required /></label>
        <label>Miktar <input v-model="yeni.quantity" type="number" min="1" required /></label>
        <label>Ad <input v-model="yeni.name" required /></label>
        <label>Telefon <input v-model="yeni.phone" required /></label>
        <label>Aciliyet (1-10) <input v-model="yeni.urgency" type="number" min="1" max="10" required /></label>
        <label>Kişi sayısı <input v-model="yeni.peopleCount" type="number" min="1" required /></label>
        <button type="submit">Talep oluştur</button>
      </form>

      <div class="kart">
        <div class="baslik">
          <h2>Talepler</h2>
          <select v-model="filtre">
            <option value="">Tüm durumlar</option>
            <option value="open">open</option>
            <option value="matched">matched</option>
            <option value="in_progress">in_progress</option>
          </select>
        </div>
        <table>
          <thead><tr><th>Id</th><th>Durum</th><th>Öncelik</th><th>Kalemler</th><th>Kişi</th><th></th></tr></thead>
          <tbody>
            <tr v-for="t in talepler" :key="t._id">
              <td>…{{ kisa(t._id) }}</td>
              <td><span :class="['rozet', t.status]">{{ t.status }}</span></td>
              <td>{{ t.priorityScore }}</td>
              <td>{{ t.items.map((i) => i.quantity + ' ' + i.product).join(', ') }}</td>
              <td>{{ t.peopleCount }}</td>
             <td><button v-if="t.status === 'open'" @click="esle(t._id)">Eşleştir</button><button v-if="t.status === 'open' || t.status === 'cancelled'" class="ikincil" @click="sil(t._id)">Sil</button></td>
            </tr>
            <tr v-if="!talepler.length"><td colspan="6" class="bos">Talep yok</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="sekme === 'atamalar'" class="kart">
      <h2>Atamalar</h2>
      <table>
        <thead><tr><th>Id</th><th>Talep</th><th>Durum</th><th>Kalemler</th><th></th></tr></thead>
        <tbody>
          <tr v-for="a in atamalar" :key="a._id">
            <td>…{{ kisa(a._id) }}</td>
            <td>…{{ kisa(a.requestId) }}</td>
            <td><span :class="['rozet', a.status]">{{ a.status }}</span></td>
            <td>{{ (a.items || []).map((i) => i.quantity + ' ' + i.product).join(', ') }}</td>
            <td>
              <template v-if="a.status === 'proposed'">
                <button @click="onayla(a._id)">Onayla</button>
                <button class="ikincil" @click="iptal(a._id)">İptal</button>
              </template>
            </td>
          </tr>
          <tr v-if="!atamalar.length"><td colspan="5" class="bos">Atama yok</td></tr>
        </tbody>
      </table>
    </section>

    <section v-if="sekme === 'stok'" class="kart">
      <h2>Stok <small>(gateway üzerinden gRPC)</small></h2>
      <table>
        <thead><tr><th>Depo</th><th>Ürün</th><th>Toplam</th><th>Ayrılmış</th><th>Boş</th></tr></thead>
        <tbody>
          <tr v-for="s in stok" :key="s._id">
            <td>…{{ kisa(s.warehouseId) }}</td><td>{{ s.product }}</td>
            <td>{{ s.quantity }}</td><td>{{ s.reservedQuantity }}</td><td>{{ s.available }}</td>
          </tr>
          <tr v-if="!stok.length"><td colspan="5" class="bos">Stok yok</td></tr>
        </tbody>
      </table>
    </section>

    <section v-if="sekme === 'depremler'" class="kart">
      <div class="baslik">
        <h2>Son depremler <small>(AFAD)</small></h2>
        <span>
          Enlem <input v-model="konum.lat" type="number" step="any" class="kucuk" />
          Boylam <input v-model="konum.lon" type="number" step="any" class="kucuk" />
          <button @click="yukleDepremler">Getir</button>
        </span>
      </div>
      <table>
        <thead><tr><th>Zaman (UTC)</th><th>Büyüklük</th><th>Derinlik</th><th>Yer</th></tr></thead>
        <tbody>
          <tr v-for="d in depremler" :key="d.id">
            <td>{{ d.zaman }}</td><td>{{ d.buyukluk }}</td><td>{{ d.derinlikKm }} km</td><td>{{ d.yer }}</td>
          </tr>
          <tr v-if="!depremler.length"><td colspan="4" class="bos">Deprem yok</td></tr>
        </tbody>
      </table>
    </section>

    <section v-if="sekme === 'bildirimler'" class="kart">
      <h2>Bildirimler <small>(SOAP)</small></h2>
      <table>
        <thead><tr><th>Zaman</th><th>Tür</th><th>Mesaj</th></tr></thead>
        <tbody>
          <tr v-for="b in bildirimler" :key="b.id">
            <td>{{ b.createdAt }}</td><td>{{ b.type }}</td><td>{{ b.message }}</td>
          </tr>
          <tr v-if="!bildirimler.length"><td colspan="3" class="bos">Bildirim yok</td></tr>
        </tbody>
      </table>
    </section>
  </main>
</template>

<style>
:root { color-scheme: light; color: #1f2937; background: #f3f4f6; }
body { display: block; place-items: initial; margin: 0; min-width: 0; font-family: system-ui, sans-serif; }
#app { max-width: 1100px; margin: 0 auto; padding: 1rem 1.25rem 3rem; text-align: left; }
header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .5rem; }
h1 { font-size: 1.5rem; margin: .5rem 0; color: #111827; }
h2 { font-size: 1.1rem; margin: 0 0 .75rem; color: #111827; }
small { color: #6b7280; font-weight: 400; }
.saglik { display: flex; gap: .75rem; font-size: .85rem; }
.nokta::before { content: ''; display: inline-block; width: .6rem; height: .6rem; border-radius: 50%; margin-right: .3rem; }
.nokta.ok::before { background: #16a34a; }
.nokta.kapali::before { background: #dc2626; }
nav { display: flex; gap: .4rem; margin: .75rem 0; flex-wrap: wrap; }
button { cursor: pointer; border: 0; border-radius: 6px; padding: .45rem .8rem; background: #2563eb; color: #fff; font: inherit; font-size: .9rem; }
button:hover { background: #1d4ed8; }
nav button { background: #e5e7eb; color: #1f2937; }
nav button.aktif { background: #2563eb; color: #fff; }
nav .yenile { margin-left: auto; }
button.ikincil { background: #9ca3af; margin-left: .3rem; }
.kart { background: #fff; border-radius: 10px; padding: 1rem 1.25rem; margin-bottom: 1rem; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.baslik { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .5rem; }
.form { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: .6rem; align-items: end; }
.form h2 { grid-column: 1 / -1; margin: 0; }
label { display: flex; flex-direction: column; font-size: .8rem; color: #4b5563; gap: .2rem; }
input, select { font: inherit; padding: .4rem .5rem; border: 1px solid #d1d5db; border-radius: 6px; background: #fff; color: #1f2937; }
input.kucuk { width: 6rem; }
table { width: 100%; border-collapse: collapse; font-size: .9rem; }
th, td { text-align: left; padding: .5rem .4rem; border-bottom: 1px solid #e5e7eb; }
th { color: #6b7280; font-weight: 600; }
.bos { text-align: center; color: #9ca3af; padding: 1.2rem; }
.rozet { padding: .15rem .5rem; border-radius: 999px; font-size: .78rem; background: #e5e7eb; }
.rozet.open, .rozet.proposed { background: #dbeafe; color: #1e40af; }
.rozet.matched, .rozet.confirmed, .rozet.in_progress { background: #dcfce7; color: #166534; }
.rozet.rolled_back, .rozet.cancelled { background: #fee2e2; color: #991b1b; }
.mesaj { padding: .6rem .9rem; border-radius: 8px; margin: 0 0 .75rem; font-size: .92rem; }
.mesaj.tamam { background: #dcfce7; color: #166534; }
.mesaj.hata { background: #fee2e2; color: #991b1b; }
</style>