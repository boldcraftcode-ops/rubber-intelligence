import { createContext, ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { bahasaSekarang, useBahasa } from "./i18n";

/* ---------- format tampilan mengikuti preferensi pengguna ---------- */
export type PreferensiFormat = {
  desimal_angka: number;
  desimal_persen: number;
  satuan_berat: "kg" | "ton" | "otomatis";
  pemisah_desimal: "," | "."; format_tanggal: "dd/mm/yyyy" | "mm/dd/yyyy" | "yyyy-mm-dd";
  angka_ringkas: boolean; tema: "terang" | "gelap" | "sistem"; kepadatan: "nyaman" | "ringkas";
  ukuran_huruf: "kecil" | "normal" | "besar"; kurangi_animasi: boolean;
  halaman_awal: "ringkasan" | "analisis" | "stok" | "traceability";
  baris_per_halaman: 10 | 25 | 50 | 100; ingat_filter: boolean; pemisah_csv: "," | ";";
};

export const PREFERENSI_TAMPILAN_BAKU: PreferensiFormat = {
  desimal_angka: 3, desimal_persen: 1, satuan_berat: "otomatis",
  pemisah_desimal: ",", format_tanggal: "dd/mm/yyyy", angka_ringkas: false,
  tema: "terang", kepadatan: "nyaman", ukuran_huruf: "normal", kurangi_animasi: false,
  halaman_awal: "ringkasan", baris_per_halaman: 25, ingat_filter: true, pemisah_csv: ",",
};
let preferensiFormatAktif = PREFERENSI_TAMPILAN_BAKU;

export function aturPreferensiFormat(nilai?: Partial<PreferensiFormat>) {
  preferensiFormatAktif = { ...PREFERENSI_TAMPILAN_BAKU, ...nilai };
}

const formatLokal = () => bahasaSekarang() === "id" ? "id-ID" : "en-US";
export const fmtAngka = (n: number | null | undefined, desimal?: number) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "–"
    : new Intl.NumberFormat(formatLokal(), {
        minimumFractionDigits: desimal ?? preferensiFormatAktif.desimal_angka,
        maximumFractionDigits: desimal ?? preferensiFormatAktif.desimal_angka,
      }).formatToParts(n).map((part) => part.type === "decimal" ? preferensiFormatAktif.pemisah_desimal : part.value).join("");

export const fmtJumlah = (n: number | null | undefined, _desimalLama?: number) =>
  fmtAngka(n, preferensiFormatAktif.desimal_angka);
export const fmtHarga = (n: number | null | undefined, _desimalLama?: number) =>
  fmtAngka(n, preferensiFormatAktif.desimal_angka);
export const fmtPersen = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "–" : fmtAngka(n, preferensiFormatAktif.desimal_persen);
export const fmtUang = (n: number | null | undefined, desimal?: number) =>
  n === null || n === undefined || !Number.isFinite(n) ? "–" : new Intl.NumberFormat(formatLokal(), {
    style: "currency", currency: "IDR", minimumFractionDigits: desimal ?? preferensiFormatAktif.desimal_angka,
    maximumFractionDigits: desimal ?? preferensiFormatAktif.desimal_angka,
  }).format(n);

export const labelSatuanBerat = () => {
  const satuan = preferensiFormatAktif.satuan_berat;
  if (satuan === "kg") return "kg";
  return bahasaSekarang() === "id" ? "ton" : "MT";
};

/** Berat masuk dalam kilogram; konversi angka dan label dilakukan bersama. */
export const fmtBerat = (kg: number | null | undefined, _desimalLama?: number) => {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return "–";
  const satuan = preferensiFormatAktif.satuan_berat === "otomatis"
    ? kg < 1000 ? "kg" : "ton"
    : preferensiFormatAktif.satuan_berat;
  const nilai = satuan === "kg" ? kg : kg / 1000;
  const label = satuan === "kg" ? "kg" : bahasaSekarang() === "id" ? "ton" : "MT";
  return `${fmtAngka(nilai, preferensiFormatAktif.desimal_angka)} ${label}`;
};

export const fmtTanggal = (iso: string) => {
  const [y, m, d] = iso.split("-");
  switch (preferensiFormatAktif.format_tanggal) {
    case "mm/dd/yyyy": return `${m}/${d}/${y}`;
    case "yyyy-mm-dd": return `${y}-${m}-${d}`;
    default: return `${d}/${m}/${y}`;
  }
};

export const fmtAngkaRingkas = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(n)) return "–";
  if (!preferensiFormatAktif.angka_ringkas || Math.abs(n) < 1_000_000) return fmtJumlah(n);
  const juta = n / 1_000_000;
  return `${fmtAngka(juta, Math.abs(juta) < 10 ? 1 : 0)} ${bahasaSekarang() === "id" ? "jt" : "M"}`;
};

/** Menginterpolasi angka dari nilai sebelumnya, tanpa mengubah format tampilan
 *  pemanggil (fmtAngka tetap menentukan desimal dan locale). */
export function useCountUp(nilai: number | null | undefined, durasi = 240) {
  const [nilaiTampil, setNilaiTampil] = useState<number | null>(null);
  const [arah, setArah] = useState<"naik" | "turun" | null>(null);
  const [kilat, setKilat] = useState(false);
  const nilaiBerjalan = useRef<number | null>(null);
  const nilaiSasaran = useRef<number | null>(null);
  const bingkai = useRef<number | null>(null);
  const timerKilat = useRef<number | null>(null);

  useEffect(() => {
    if (bingkai.current !== null) cancelAnimationFrame(bingkai.current);
    if (timerKilat.current !== null) window.clearTimeout(timerKilat.current);
    if (nilai === null || nilai === undefined || !Number.isFinite(nilai)) {
      nilaiBerjalan.current = null;
      nilaiSasaran.current = null;
      setNilaiTampil(null);
      setArah(null);
      setKilat(false);
      return;
    }

    const lama = nilaiSasaran.current;
    const awal = nilaiBerjalan.current ?? 0;
    const arahBaru = lama === null || nilai === lama ? null : nilai > lama ? "naik" : "turun";
    nilaiSasaran.current = nilai;
    if (arahBaru) {
      setArah(arahBaru);
      setKilat(true);
      timerKilat.current = window.setTimeout(() => {
        setKilat(false);
        setArah(null);
        timerKilat.current = null;
      }, 260);
    } else {
      setArah(null);
      setKilat(false);
    }

    const gerakDikurangi = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (awal === nilai || gerakDikurangi) {
      nilaiBerjalan.current = nilai;
      setNilaiTampil(nilai);
      return;
    }

    const mulai = performance.now();
    const langkah = (kini: number) => {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        bingkai.current = null;
        nilaiBerjalan.current = nilai;
        setNilaiTampil(nilai);
        return;
      }
      const porsi = Math.min(1, (kini - mulai) / durasi);
      const halus = 1 - Math.pow(1 - porsi, 3);
      const nilaiInterpole = awal + (nilai - awal) * halus;
      nilaiBerjalan.current = nilaiInterpole;
      setNilaiTampil(nilaiInterpole);
      if (porsi < 1) bingkai.current = requestAnimationFrame(langkah);
      else {
        bingkai.current = null;
        nilaiBerjalan.current = nilai;
        setNilaiTampil(nilai);
      }
    };
    bingkai.current = requestAnimationFrame(langkah);

    return () => {
      if (bingkai.current !== null) cancelAnimationFrame(bingkai.current);
      if (timerKilat.current !== null) window.clearTimeout(timerKilat.current);
    };
  }, [nilai, durasi]);

  return { nilai: nilaiTampil, arah, kilat };
}

export const NAMA_BULAN = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export const hariIni = () => new Date().toISOString().slice(0, 10);

/* ---------- API ----------
   Di development URL relatif (proxy satu-origin). Bila tampilan web dipisah
   dari API, VITE_API_URL berisi https://api.domain-anda; cookie sesi login
   ikut dikirim (credentials: include). */
const API_URL: string = (import.meta as any).env?.VITE_API_URL ?? "";

export const urlApi = (path: string) => `${API_URL}${path}`;

/* ---------- token sesi cadangan ----------
   Cookie HttpOnly (`op_sesi`) adalah cara utama. Namun bila aplikasi dibuka di
   dalam iframe (preview/embed) atau browser memblokir cookie lintas situs,
   cookie tidak pernah terkirim: login berhasil lalu permintaan berikutnya 401,
   sehingga pengguna kembali ke form login. Untuk itu API juga mengirim token
   pada saat login, disimpan di sini, dan dikirim lewat header Authorization. */
const KUNCI_TOKEN = "op-margin.token";

/* Salinan di MEMORI. Ini penting: di dalam iframe yang di-sandbox browser juga
   memblokir localStorage (melempar galat), sehingga token tidak bisa disimpan
   sama sekali dan setiap permintaan kembali 401. Salinan memori membuat sesi
   tetap hidup selama halaman belum dimuat ulang. */
let tokenMemori: string | null = null;

export const tokenSesi = (): string | null => {
  if (tokenMemori) return tokenMemori;
  try { return localStorage.getItem(KUNCI_TOKEN); } catch { return null; }
};

export const simpanToken = (token: string | null | undefined) => {
  tokenMemori = token || null;
  try {
    if (token) localStorage.setItem(KUNCI_TOKEN, token);
    else localStorage.removeItem(KUNCI_TOKEN);
  } catch { /* localStorage diblokir: salinan memori sudah menyimpan */ }
};

const kepalaSesi = (): Record<string, string> => {
  const t = tokenSesi();
  return t ? { Authorization: `Bearer ${t}` } : {};
};

export async function ambilJson(url: string, init: RequestInit = {}) {
  // Ambil token yang dipakai request ini agar respons 401 dari request lama
  // (mis. cek sesi sebelum login) tidak menghapus token hasil login terbaru.
  const tokenDipakai = tokenSesi();
  const headers = new Headers(tokenDipakai ? { Authorization: `Bearer ${tokenDipakai}` } : {});
  new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  const r = await fetch(urlApi(url), {
    ...init,
    credentials: "include",
    headers,
  });
  if (r.status === 401) {
    // Jangan biarkan respons 401 lama / tanpa sesi menghapus token login baru.
    if (tokenDipakai && tokenSesi() === tokenDipakai) simpanToken(null);
    let detail = "Belum login. Silakan masuk dengan username dan sandi Anda.";
    try { detail = (await r.json()).detail ?? detail; } catch { /* abaikan */ }
    throw galatApi(detail, 401);
  }
  if (!r.ok) {
    let detail = "Gagal memuat data.";
    try { detail = (await r.json()).detail ?? detail; } catch { /* abaikan */ }
    throw galatApi(detail, r.status);
  }
  return r.json();
}

/* ---------- galat API + pesan ramah ----------
   Kasus yang sering membingungkan: endpoint baru (Margin Bridge, Days of
   Cover, Jelaskan ke saya) menjawab 404 "Not Found" karena proses API yang
   berjalan masih KODE LAMA (jendela API lama belum ditutup). Pesannya
   diterjemahkan supaya tidak tampak seperti aplikasi rusak. */
export interface GalatApi extends Error { status: number; }

export const galatApi = (pesan: string, status: number): GalatApi => {
  const e = new Error(pesan) as GalatApi;
  e.status = status;
  return e;
};

export function pesanGalat(e: unknown): string {
  const err = e as GalatApi | undefined;
  const teks = err?.message ?? "Gagal memuat data.";
  if (err?.status === 404 && /^not found$/i.test(teks.trim())) {
    return ("Fitur ini tidak dikenali oleh API yang sedang berjalan — biasanya "
      + "karena jendela \"OP Margin - API\" dari sesi sebelumnya masih hidup "
      + "(memakai kode lama). Tutup jendela API lama, lalu jalankan "
      + "start-web.bat lagi, dan muat ulang halaman ini (Ctrl+F5).");
  }
  if (err?.status === 404) return teks;
  if (err?.status === 422) return `Permintaan tidak valid: ${teks}`;
  return teks;
}

export async function kirimJson(url: string, body: unknown) {
  const r = await fetch(urlApi(url), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...kepalaSesi() },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.detail ?? "Gagal menyimpan.");
  return data;
}

/* Kirim dengan metode bebas (POST/PUT/DELETE) — dipakai menu Master Vendor.
   `body` objek dikirim sebagai JSON; FormData/Blob dikirim apa adanya. */
export async function kirimMetode(url: string, metode: "POST" | "PUT" | "DELETE",
                                  body?: unknown) {
  const kep: Record<string, string> = { ...kepalaSesi() };
  let isi: BodyInit | undefined;
  if (body instanceof FormData || body instanceof Blob) {
    isi = body;                      // biarkan browser menyetel Content-Type
  } else if (body !== undefined) {
    kep["Content-Type"] = "application/json";
    isi = JSON.stringify(body);
  }
  const r = await fetch(urlApi(url), {
    method: metode, credentials: "include", headers: kep, body: isi,
  });
  let data: any = null;
  try { data = await r.json(); } catch { /* jawaban tanpa isi */ }
  if (!r.ok) {
    if (r.status === 401) simpanToken(null);
    throw galatApi(data?.detail ?? "Gagal menyimpan.", r.status);
  }
  return data;
}

/* ---------- gaya (tema korporat: navy, merah, putih) ---------- */
export const NAVY = "#1D2434";
export const MERAH = "#FF1313";
export const ABU = "#64676C";

export const kelasInput =
  "w-full rounded-sm border border-[#D5D7DB] bg-white px-3 py-2 text-sm text-[#1D2434] " +
  "placeholder-[#9AA0A6] focus:outline-none focus:border-[#FF1313] focus:ring-2 " +
  "focus:ring-[#FF1313]/20 transition-colors";

export const kelasLabel =
  "block text-[11px] font-semibold uppercase tracking-wider text-[#64676C] mb-1.5";

export const kelasTombol =
  "rounded-sm bg-[#FF1313] px-4 py-2 text-sm font-semibold text-white " +
  "hover:bg-[#D90F0F] disabled:opacity-40 disabled:cursor-not-allowed " +
  "transition-colors shadow-sm shadow-[#1D2434]/10";

export const kelasTombolKecil =
  "rounded-sm border border-[#D5D7DB] bg-white px-2.5 py-1 text-xs font-semibold " +
  "text-[#1D2434] hover:border-[#FF1313] hover:text-[#FF1313] transition-colors";

export const kelasTombolNav =
  "rounded-sm border border-[#D5D7DB] bg-[#1D2434] px-2.5 py-1 text-xs font-semibold " +
  "text-white hover:bg-[#2A3345] transition-colors";

/** Blok shimmer ringan; alasan: memberi bentuk dan lokasi konten sebelum data
 *  kartu tersedia tanpa menyamarkan area yang sedang dimuat. */
export function Kerangka({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`kerangka-shimmer ${className}`} />;
}

export function KerangkaMuatKartu({ className = "" }: { className?: string }) {
  const { t } = useBahasa();
  return (
    <div role="status" aria-label={t("Sedang memuat data…")} className={`space-y-3 py-2 ${className}`}>
      <span className="sr-only">{t("Sedang memuat data…")}</span>
      <Kerangka className="h-5 w-1/3" />
      <Kerangka className="h-10 w-2/3" />
      <div className="grid grid-cols-3 gap-3">
        <Kerangka className="h-4 w-full" />
        <Kerangka className="h-4 w-4/5" />
        <Kerangka className="h-4 w-3/4" />
      </div>
    </div>
  );
}

/** Placeholder singkat untuk tabel utama; sengaja hanya beberapa baris agar
 *  tabel intake besar tidak membuat ribuan elemen shimmer. */
export function KerangkaMuatTabel({ kolom = 10, baris = 4 }: { kolom?: number; baris?: number }) {
  const { t } = useBahasa();
  const lebarKolom = `repeat(${Math.max(1, kolom)}, minmax(0, 1fr))`;
  return (
    <>
      <tr>
        <td colSpan={kolom} className="sr-only">
          <span role="status" aria-live="polite">{t("Sedang memuat data…")}</span>
        </td>
      </tr>
      {Array.from({ length: baris }, (_, indeks) => (
        <tr key={indeks} aria-hidden="true" className="border-t border-[#EDEFF2]">
          <td colSpan={kolom} className="px-3 py-2">
            <div className="grid gap-2" style={{ gridTemplateColumns: lebarKolom }}>
              {Array.from({ length: Math.max(1, kolom) }, (_, sel) => (
                <Kerangka key={sel} className={`h-3 ${sel === 0 ? "w-3/4" : sel % 3 === indeks % 3 ? "w-4/5" : "w-1/2"}`} />
              ))}
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function PengukurAmbang({ label, nilai, ambang, nilaiTeks, ambangTeks }: {
  label: string;
  nilai: number | null | undefined;
  ambang: number | null | undefined;
  nilaiTeks: string;
  ambangTeks: string;
}) {
  const { t } = useBahasa();
  const rasio = nilai != null && ambang != null && ambang > 0
    ? nilai / ambang : null;
  const [skala, setSkala] = useState(0);
  useEffect(() => {
    setSkala(rasio == null ? 0 : Math.max(0, Math.min(1, rasio / 1.5)));
  }, [rasio]);
  if (rasio == null || !Number.isFinite(rasio)) return null;

  const aman = rasio >= 1;
  const status = t(aman ? "Di atas ambang" : "Di bawah ambang");
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center justify-between gap-1 text-[9px] leading-tight">
        <span className="text-[#64676C]">{t(label)}</span>
        <span className={`whitespace-nowrap font-semibold tabular-nums ${aman ? "text-[#15803D]" : "text-[#FF1313]"}`}>
          {aman ? "▲" : "▼"} {status} · {nilaiTeks}/{ambangTeks}
        </span>
      </div>
      <div role="progressbar" aria-label={t(label)} aria-valuemin={0} aria-valuemax={150}
           aria-valuenow={Math.max(0, Math.min(150, rasio * 100))}
           aria-valuetext={`${status}: ${nilaiTeks} / ${ambangTeks}`}
           className="relative h-2 rounded-full bg-[#EDEFF2]">
        <span aria-hidden="true"
              className={`absolute inset-y-0 left-0 w-full origin-left rounded-full ${aman ? "bg-[#15803D]" : "bg-[#FF1313]"} pengukur-isi`}
              style={{ transform: `scaleX(${skala})` }} />
        <span aria-hidden="true" className="absolute left-2/3 top-[-2px] h-3 w-[2px] rounded bg-[#1D2434]" />
      </div>
    </div>
  );
}

export function Pesan({ jenis, teks }: { jenis: "sukses" | "error"; teks: string }) {
  return (
    <p className={`mt-3 rounded-sm px-3 py-2 text-sm border ${
      jenis === "sukses"
        ? "bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]"
        : "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"}`}>
      {teks}
    </p>
  );
}

/* ---------- modal "Jelaskan ke saya" ----------
   Prinsip: jawaban dulu, bukti kemudian (What -> So what -> Now what).
   Satu angka utama, bahasa sehari-hari, maksud tindakan di akhir.
   Lapisan kedua (angka pendukung + rumus) hanya dibuka bila ditanyakan. */
function ModalJelaskan({ idMetrik, judul, qs, tutup }: {
  idMetrik: string; judul: string; qs?: string; tutup: () => void;
}) {
  const { t } = useBahasa();
  const [detail, setDetail] = useState(false);
  const q = useQuery({
    queryKey: ["jelaskan", idMetrik, qs ?? ""],
    queryFn: () => ambilJson(`/api/jelaskan/${idMetrik}${qs ?? ""}`),
    retry: false,
  });
  const d = q.data;

  const bagian: [string, string, string[]][] = d ? [
    [t("Apa yang terjadi"), "📌", d.what ?? []],
    [t("Kenapa begitu"), "🔎", d.so_what ?? []],
    [t("Apa yang perlu dilakukan"), "🧭", d.now_what ?? []],
  ] : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
         onClick={tutup}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-sm bg-white border border-[#E4E5E8] p-6 shadow-xl shadow-[#1D2434]/10"
           onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wide text-[#FF1313]">
              {t("Jelaskan ke saya")}
            </p>
            <h3 className="text-lg font-semibold text-[#1D2434]">{judul}</h3>
          </div>
          <button className={kelasTombolKecil} onClick={tutup}>{t("Tutup")}</button>
        </div>

        {q.isLoading && <p className="mt-4 text-sm text-[#64676C]">{t("Menyusun penjelasan…")}</p>}
        {q.error && (
          <p className="mt-4 rounded-sm bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-sm text-[#B91C1C]">
            {pesanGalat(q.error)}
          </p>
        )}

        {d && (
          <>
            {/* Satu angka utama — tidak lebih */}
            {d.angka_utama && (
              <div className="mt-3 rounded-sm border border-[#FF1313]/40 bg-[#FFF1F1] p-4">
                <div className="text-3xl font-bold font-mono text-[#1D2434]">
                  {d.angka_utama.nilai}
                </div>
                <div className="text-xs text-[#1D2434] mt-0.5">{d.angka_utama.label}</div>
              </div>
            )}

            {!d.ada_data && (
              <p className="mt-3 rounded-sm bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-sm text-[#B45309]">
                {t("Datanya belum cukup untuk menjelaskan kartu ini.")}
              </p>
            )}

            <div className="mt-3 grid gap-3">
              {bagian.map(([nama, ikon, isi]) => (
                isi.length > 0 && (
                  <section key={nama} className="rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] p-3">
                    <h4 className="text-sm font-semibold text-[#FF1313] mb-1">{ikon} {nama}</h4>
                    <ul className="grid gap-1">
                      {isi.map((kalimat, i) => (
                        <li key={i} className="text-sm leading-relaxed text-[#1D2434] flex gap-1.5">
                          <span className="text-[#64676C] shrink-0">•</span><span>{kalimat}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              ))}
            </div>

            {d.analogi && (
              <p className="mt-3 rounded-sm bg-[#F0F9FF] border border-[#BAE6FD] px-3 py-2 text-sm text-[#0369A1]">
                💡 {d.analogi}
              </p>
            )}
            {d.cara_baca && (
              <p className="mt-2 text-xs text-[#64676C]">
                <b className="text-[#1D2434]">{t("Cara membaca grafik")}:</b> {d.cara_baca}
              </p>
            )}
            {(d.catatan ?? []).map((c: string, i: number) => (
              <p key={i} className="mt-1 text-xs text-[#64676C]">ℹ {c}</p>
            ))}

            {/* Lapisan kedua: hanya bila ditanyakan */}
            <button className={`${kelasTombolKecil} mt-4`} onClick={() => setDetail(!detail)}>
              {detail ? "▾" : "▸"} {t("Lihat detail angka & rumus")}
            </button>
            {detail && (
              <div className="mt-2 grid gap-3">
                {(d.detail ?? []).map((tabel: any, i: number) => (
                  <div key={i} className="overflow-x-auto rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] p-3">
                    <div className="text-xs font-semibold text-[#1D2434] mb-1">{tabel.judul}</div>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[#64676C] border-b">
                          {(tabel.kolom ?? []).map((k: string) => (
                            <th key={k} className="py-1 pr-3 whitespace-nowrap">{k}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(tabel.baris ?? []).map((b: any[], j: number) => (
                          <tr key={j} className="border-b border-[#EDEFF2]">
                            {b.map((sel, k) => (
                              <td key={k} className={`py-1 pr-3 ${k === 0 ? "text-[#1D2434]" : "font-mono text-[#64676C]"}`}>
                                {sel}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
                {d.rumus && (
                  <div className="rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] p-3">
                    <div className="text-xs font-semibold text-[#1D2434] mb-1">
                      {t("Cara dihitung (rujukan teknis)")}
                    </div>
                    <p className="text-xs text-[#64676C] whitespace-pre-line">{d.rumus}</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- preview lokal dan muat ulang per kartu ---------- */
export const KUNCI_CACHE_PREVIEW_KARTU = new Set([
  "tahun", "ringkasan", "ringkasan-elemen", "rca-rm-stock-intake-pricing",
  "margin-bulanan-grafik", "grafik-margin", "margin-bridge", "days-of-cover",
  "doc-strip", "bridge-strip", "alarm-strip", "kualitas-strip", "rekomendasi-strip",
  "tren-penerimaan", "komposisi-penerimaan", "penerimaan", "penerimaan-vendor",
  "penerimaan-provinsi", "tonase", "konsentrasi", "grade", "intake-terakhir",
  "intake-terakhir-opsi", "reject", "margin-harian", "margin-per", "peta-intake-provinsi",
  "peta-potensi-karet", "peta-batas-provinsi-indonesia",
]);

type KonteksKueriKartu = {
  daftarKueri: Map<string, () => Promise<unknown>>;
  /** "filter" = tombol Refresh dirender di baris periode, bukan di header. */
  letakRefresh: "header" | "filter";
  refresh: { jalankan: () => void; sedang: boolean; judul: string };
  /** Kartu otomatis memuat datanya sendiri dan tidak punya tombol Refresh. */
  otomatis: boolean;
};
const konteksKueriKartu = createContext<KonteksKueriKartu | null>(null);

/** Query di dalam kartu menampilkan cache tetapi hanya mengambil jaringan saat
 *  Refresh ditekan — KECUALI kartu bertanda `otomatis`. Panel analisa yang
 *  dibuka eksplisit sebaiknya memakai `useQuery` biasa, bukan hook ini. */
export function useQueryKartu<TData = any>(opsi: any) {
  const konteks = useContext(konteksKueriKartu);
  const kunci = JSON.stringify(opsi.queryKey);
  const dikunci = Boolean(konteks && !konteks.otomatis);
  const query = useQuery<TData>({
    ...opsi,
    // Kartu biasa: tampilkan cache, jangan ambil data baru sampai Refresh.
    // Kartu otomatis: pakai aturan enabled seperti query biasa.
    enabled: dikunci ? false : (opsi.enabled ?? true),
    ...(dikunci ? {
      staleTime: opsi.staleTime ?? Infinity,
      gcTime: opsi.gcTime ?? 30 * 24 * 60 * 60 * 1000,
    } : {}),
  });
  if (konteks && !konteks.otomatis) {
    konteks.daftarKueri.set(kunci, () =>
      opsi.enabled === false ? Promise.resolve() : query.refetch(),
    );
  }
  return query;
}

export function KartuMuatSaatDiminta({ judul, anak, siap = true,
                                      setelahDiminta, kunciRefreshTambahan = [],
                                      letakRefresh = "header", otomatis = true }: {
  judul: string;
  keterangan?: string;
  anak: ReactNode;
  /** False menandai kartu yang juga menunggu query bersama di komponen induk. */
  siap?: boolean;
  setelahDiminta?: () => void;
  /** Query induk yang ikut dimuat ulang oleh tombol kartu ini. */
  kunciRefreshTambahan?: unknown[][];
  /** "filter" memindahkan Refresh ke baris periode memakai
   *  <TombolRefreshKartu />; bawaan tetap di kanan header. */
  letakRefresh?: "header" | "filter";
  /** True = data dimuat otomatis, header tanpa tombol Refresh. */
  otomatis?: boolean;
}) {
  const { t } = useBahasa();
  const queryClient = useQueryClient();
  const [nomorRefresh, setNomorRefresh] = useState(0);
  const [sedangRefresh, setSedangRefresh] = useState(false);
  const daftarKueri = useRef(new Map<string, () => Promise<unknown>>());
  const kunciTambahanRef = useRef(kunciRefreshTambahan);
  kunciTambahanRef.current = kunciRefreshTambahan;

  useEffect(() => {
    if (!nomorRefresh) return;
    let masihAktif = true;
    const aktif = queryClient.getQueryCache().getAll().filter((query) => query.getObserversCount() > 0);
    const aktifSet = new Set(aktif.map((query) => JSON.stringify(query.queryKey)));
    for (const kunci of daftarKueri.current.keys()) {
      if (!aktifSet.has(kunci)) daftarKueri.current.delete(kunci);
    }
    const permintaanKartu = aktif
      .map((query) => daftarKueri.current.get(JSON.stringify(query.queryKey)))
      .filter((muat): muat is () => Promise<unknown> => !!muat)
      .map((muat) => muat());
    const kunciInduk = new Set(kunciTambahanRef.current.map((kunci) => JSON.stringify(kunci)));
    // Query induk yang belum memiliki cache akan dimulai saat `setelahDiminta`
    // mengaktifkannya. Yang sudah punya preview dipaksa mengambil data baru di sini.
    const permintaanInduk = queryClient.refetchQueries({
      type: "active",
      predicate: (query) => kunciInduk.has(JSON.stringify(query.queryKey)) && query.state.data !== undefined,
    });
    setSedangRefresh(true);
    Promise.all([...permintaanKartu, permintaanInduk]).finally(() => {
      if (masihAktif) setSedangRefresh(false);
    });
    return () => { masihAktif = false; };
  }, [nomorRefresh, queryClient]);

  const refresh = () => {
    setelahDiminta?.();
    setNomorRefresh((sebelumnya) => sebelumnya + 1);
  };
  const konteks: KonteksKueriKartu = {
    daftarKueri: daftarKueri.current,
    letakRefresh,
    refresh: { jalankan: refresh, sedang: sedangRefresh, judul },
    otomatis,
  };

  return (
    <div data-animasi-kartu className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[#E4E5E8] bg-white px-3 py-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#1D2434]">{t(judul)}</p>
          <p className="text-xs text-[#64676C]">
            {otomatis
              ? t("Data dimuat otomatis")
              : siap
                ? t(letakRefresh === "filter"
                    ? "Preview lokal bila tersedia · pilih periode, lalu tekan Refresh di sampingnya"
                    : "Preview lokal bila tersedia · pilih periode, lalu tekan Refresh pada kartu ini")
                : t("Menampilkan preview · data utama menunggu dimuat ulang")}
          </p>
        </div>
        {!otomatis && letakRefresh === "header" && (
          <button type="button" className={kelasTombolAnalisa} onClick={refresh} disabled={sedangRefresh}
                  aria-label={`${t("Refresh")} ${t(judul)}`}>
            {sedangRefresh ? `⏳ ${t("Memuat…")}` : `↻ ${t("Refresh")}`}
          </button>
        )}
      </div>
      <konteksKueriKartu.Provider value={konteks}>{anak}</konteksKueriKartu.Provider>
    </div>
  );
}

/** Refresh untuk kartu yang menaruh tombolnya di baris filter periode.
 *  Aksi diambil dari KartuMuatSaatDiminta terdekat, sehingga tombol yang
 *  berada persis di samping input periode hanya menyegarkan kartu itu. */
export function TombolRefreshKartu({ className = "" }: { className?: string }) {
  const { t } = useBahasa();
  const konteks = useContext(konteksKueriKartu);
  if (!konteks || konteks.otomatis || konteks.letakRefresh !== "filter") return null;
  const { jalankan, sedang, judul } = konteks.refresh;
  const keterangan = `${t("Refresh")} ${t(judul)} ${t("sesuai periode")}`;
  return (
    <button type="button"
            className={`${kelasTombolAnalisa} whitespace-nowrap disabled:cursor-wait disabled:opacity-60 ${className}`}
            onClick={jalankan}
            disabled={sedang}
            aria-label={keterangan}
            title={keterangan}>
      {sedang ? `⏳ ${t("Memuat…")}` : `↻ ${t("Refresh periode ini")}`}
    </button>
  );
}

/* ---------- kartu dengan "Jelaskan ke saya" + ekspor Excel ---------- */
export function Kartu({ idMetrik, judul, keterangan, urlEkspor, qsJelaskan, anak }: {
  idMetrik: string;
  judul: string;
  keterangan?: string;
  urlEkspor?: string;
  /** Query string periode kartu (mis. "?dari=2026-01&sampai=2026-10") supaya
   *  penjelasan memakai periode yang sama dengan yang sedang dilihat. */
  qsJelaskan?: string;
  anak: ReactNode;
}) {
  const [buka, setBuka] = useState(false);
  const { t } = useBahasa();

  return (
    <section className="kartu-aksen rounded-sm bg-white p-5 shadow-[0_1px_3px_rgba(29,36,52,0.08)]
                       border border-[#E4E5E8]">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div>
          <h2 className="text-lg font-semibold text-[#1D2434]">{t(judul)}</h2>
          {keterangan && <p className="text-sm text-[#64676C]">{t(keterangan)}</p>}
        </div>
        <div className="flex gap-2 shrink-0">
          <button className={`${kelasTombolKecil} border-[#FF1313]`} onClick={() => setBuka(true)}>
            ✨ {t("Jelaskan ke saya")}
          </button>
          {urlEkspor && (
            <a className={kelasTombolKecil}
               href={urlApi(`${urlEkspor}${urlEkspor.includes("?") ? "&" : "?"}format=xlsx`)}>
              {t("Ekspor Excel")}
            </a>
          )}
        </div>
      </div>
      <div className="mt-3">{anak}</div>
      {buka && <ModalJelaskan idMetrik={idMetrik} judul={judul} qs={qsJelaskan}
                              tutup={() => setBuka(false)} />}
    </section>
  );
}


/* ---------- panel analisa 5W1H (dipakai Ringkasan & Analisis) ---------- */
const JUDUL_5W1H: [string, string, string][] = [
  ["what", "What — apa yang terjadi", "📌"],
  ["when", "When — kapan titik pentingnya", "🕒"],
  ["where", "Where — di mana", "🗺"],
  ["who", "Who — siapa", "👥"],
  ["why", "Why — mengapa (fakta + hipotesis)", "🔎"],
  ["how", "How — bagaimana menyikapi", "🧭"],
];

export function Panel5W1H({ url, judul, tutup }: {
  url: string; judul: string; tutup: () => void;
}) {
  const q = useQuery({ queryKey: ["analisa-5w1h", url], queryFn: () => ambilJson(url) });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
         onClick={tutup}>
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-sm bg-white border border-[#E4E5E8] p-6 shadow-xl shadow-[#1D2434]/10"
           onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-[#1D2434]">{judul}</h3>
            {q.data?.periode && (
              <p className="text-sm text-[#64676C]">Periode: {q.data.periode}</p>
            )}
          </div>
          <button className={kelasTombolKecil} onClick={tutup}>Tutup</button>
        </div>

        {q.isLoading && <p className="mt-4 text-sm text-[#64676C]">Menganalisa data…</p>}
        {q.error && (
          <p className="mt-4 rounded-sm bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-sm text-[#B91C1C]">
            {pesanGalat(q.error)}
          </p>
        )}
        {q.data?.ringkas && (
          <p className="mt-4 rounded-sm bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-sm text-[#B45309]">
            {q.data.ringkas}
          </p>
        )}
        {q.data && !q.data.ringkas && (
          <div className="mt-4 grid gap-4">
            {JUDUL_5W1H.map(([kunci, judulBagian, ikon]) => (
              q.data[kunci]?.length > 0 && (
                <section key={kunci} className="rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] p-3">
                  <h4 className="text-sm font-semibold text-[#FF1313] mb-1.5">
                    {ikon} {judulBagian}
                  </h4>
                  <ul className="list-disc pl-5 grid gap-1.5">
                    {q.data[kunci].map((kalimat: string, i: number) => (
                      <li key={i}
                          className={`text-sm leading-relaxed ${
                            kalimat.includes("HIPOTESIS")
                              ? "text-[#B45309]" : "text-[#1D2434]"}`}>
                        {kalimat}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            ))}
            {q.data.catatan.map((c: string, i: number) => (
              <p key={i} className="rounded-sm bg-[#F8F8F8] border border-[#E4E5E8] px-3 py-2 text-xs text-[#64676C]">
                {c}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export const kelasTombolAnalisa =
  "rounded-sm bg-[#1D2434] px-3 py-1.5 text-xs font-semibold text-white " +
  "hover:bg-[#2A3345] transition-colors";

/* ---------- kepala panel analisa (modal) ----------
   Dipakai tombol analisa yang membuka panel di atas halaman: Margin Bridge &
   Days of Cover (Margin Performance) dan Analisis tren & musiman (Intake
   Analisis). Satu bentuk untuk semua supaya tombol & panelnya seragam. */
export function KepalaPanel({ judul, periode, url, tutup }: {
  judul: string; periode?: string; url: string; tutup: () => void;
}) {
  const { t } = useBahasa();
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h3 className="text-lg font-semibold text-[#1D2434]">{judul}</h3>
        {periode && <p className="text-sm text-[#64676C]">{t("Periode")}: {periode}</p>}
      </div>
      <div className="flex gap-2 shrink-0">
        <a className={kelasTombolKecil}
           href={urlApi(`${url}${url.includes("?") ? "&" : "?"}format=xlsx`)}>
          {t("Ekspor Excel")}
        </a>
        <button className={kelasTombolKecil} onClick={tutup}>{t("Tutup")}</button>
      </div>
    </div>
  );
}

/* ---------- pemilih rentang bulan (dipakai Stok & Intake Analisis) ---------- */

/* Hari terakhir dari sebuah bulan "YYYY-MM" -> "YYYY-MM-DD". */
export const akhirBulan = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};

/* Jumlah bulan yang dicakup rentang "YYYY-MM".."YYYY-MM"
   (0 bila kosong / tidak sah). */
export const hitungJumlahBulan = (dari: string, sampai: string) => {
  if (!dari || !sampai) return 0;
  const [y1, m1] = dari.split("-").map(Number);
  const [y2, m2] = sampai.split("-").map(Number);
  if (!y1 || !y2) return 0;
  const n = (y2 - y1) * 12 + (m2 - m1) + 1;
  return n > 0 ? n : 0;
};

/* Bulan berjalan "YYYY-MM" menurut jam komputer pemakai. */
export const bulanBerjalan = (tgl: Date = new Date()) =>
  `${tgl.getFullYear()}-${String(tgl.getMonth() + 1).padStart(2, "0")}`;

/* Awal tahun berjalan "YYYY-01". */
export const awalTahunBerjalan = (tgl: Date = new Date()) => `${tgl.getFullYear()}-01`;

/* "2026-01" + "2026-10" -> "Jan 2026 – Okt 2026" (untuk judul/keterangan). */
export const labelRentangBulan = (dari: string, sampai: string) => {
  const satu = (ym: string) => {
    const [y, m] = ym.split("-").map(Number);
    if (!y || !m) return "";
    return `${NAMA_BULAN[m]} ${y}`;
  };
  const a = satu(dari), b = satu(sampai);
  if (a && b) return a === b ? a : `${a} – ${b}`;
  return a || b || "seluruh data";
};

/* Dua kotak bulan + tombol penghapus filter. Nilai state berupa "YYYY-MM";
   kosong berarti tanpa batas (seluruh data). */
export function PilihRentangBulan({ dari, sampai, setDari, setSampai,
                                    labelKosong = "hapus filter", aksi }: {
  dari: string;
  sampai: string;
  setDari: (v: string) => void;
  setSampai: (v: string) => void;
  labelKosong?: string;
  /** Slot di ujung baris, mis. Refresh yang mengikuti periode ini. */
  aksi?: ReactNode;
}) {
  const pilihCepat = (event: { currentTarget: HTMLSelectElement }) => {
    const pilihan = event.currentTarget.value;
    const sekarang = new Date();
    const tahun = sekarang.getFullYear();
    const bulan = `${tahun}-${String(sekarang.getMonth() + 1).padStart(2, "0")}`;
    const rentang: Record<string, [string, string]> = {
      semua: ["", ""],
      tahun: [`${tahun}-01`, bulan],
      bulan: [bulan, bulan],
      semester1: [`${tahun}-01`, `${tahun}-06`],
      semester2: [`${tahun}-07`, `${tahun}-12`],
    };
    const hasil = rentang[pilihan];
    if (hasil) { setDari(hasil[0]); setSampai(hasil[1]); }
    event.currentTarget.value = "";
  };

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <div>
        <label className="mb-1 block text-[#64676C]">Rentang cepat</label>
        <select className="rounded-sm border border-[#E4E5E8] bg-white px-2 py-1.5 text-[#1D2434]"
                defaultValue="" aria-label="Pilih rentang waktu cepat" onChange={pilihCepat}>
          <option value="" disabled>Pilih rentang…</option>
          <option value="semua">Seluruh data</option>
          <option value="tahun">Tahunan · tahun berjalan</option>
          <option value="bulan">Bulanan · bulan berjalan</option>
          <option value="semester1">1st half · Semester 1 (Jan–Jun)</option>
          <option value="semester2">2nd half · Semester 2 (Jul–Des)</option>
        </select>
      </div>
      <div>
        <label className="mb-1 block text-[#64676C]">Dari bulan</label>
        <input type="month" className="rounded-sm border border-[#E4E5E8] bg-white px-2 py-1.5 text-[#1D2434]"
               value={dari} onChange={(e) => setDari(e.target.value)} />
      </div>
      <div>
        <label className="mb-1 block text-[#64676C]">Sampai bulan</label>
        <input type="month" className="rounded-sm border border-[#E4E5E8] bg-white px-2 py-1.5 text-[#1D2434]"
               value={sampai} onChange={(e) => setSampai(e.target.value)} />
      </div>
      {(dari || sampai) && (
        <button className={kelasTombolKecil}
                onClick={() => { setDari(""); setSampai(""); }}>
          {labelKosong}
        </button>
      )}
      {aksi}
    </div>
  );
}
