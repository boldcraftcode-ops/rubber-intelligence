import { fmtFieldBerat } from "../satuan";
import { type ReactNode, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ambilJson, kelasInput, kelasLabel, kelasTombol, urlApi, KerangkaMuatKartu, fmtJumlah, fmtPersen } from "../bersama";

type Filter = { year: string; period: string; supplier: string; eudr: string; includeLatex: boolean };
type Wilayah = {
  name: string; level: string; code: string; dry_mt: number; traceable_mt: number;
  traceability_pct: number | null; ticket_lines: number; status_code: string;
  traceability_status: "traceable" | "partial" | "unmatched"; children: Wilayah[];
};
type TingkatGap = "Kabupaten/Kota" | "Kecamatan" | "Desa/Kelurahan";
type BarisGap = {
  name: string; path: string; dry_mt: number; traceable_mt: number;
  untraceable_mt: number; traceability_pct: number | null; ticket_lines: number;
  traceability_status: Wilayah["traceability_status"];
};

function daftarBelumTraceable(nodes: Wilayah[], tingkat: TingkatGap, parents: string[] = []): BarisGap[] {
  return nodes.flatMap((node) => {
    const path = [...parents, node.name];
    const belumTraceable = node.traceability_status !== "traceable" ||
      (node.traceability_pct !== null && node.traceability_pct < 100);
    if (node.level === tingkat) {
      return belumTraceable ? [{
        name: node.name,
        path: parents.join(" / ") || "—",
        dry_mt: node.dry_mt,
        traceable_mt: node.traceable_mt,
        untraceable_mt: Math.max(0, node.dry_mt - node.traceable_mt),
        traceability_pct: node.traceability_pct,
        ticket_lines: node.ticket_lines,
        traceability_status: node.traceability_status,
      }] : [];
    }
    return daftarBelumTraceable(node.children ?? [], tingkat, path);
  });
}

const PERIODE = [
  ["ALL", "Satu tahun"], ["H1", "Semester 1"], ["H2", "Semester 2"],
  ["Q1", "Kuartal 1"], ["Q2", "Kuartal 2"], ["Q3", "Kuartal 3"], ["Q4", "Kuartal 4"],
  ...Array.from({ length: 12 }, (_, i) => [`${i + 1}`.padStart(2, "0"), `Bulan ${`${i + 1}`.padStart(2, "0")}`]),
];

/* Tiga pilihan sourcing type yang diisi langsung dari tabel Supplier Actors.
   Kode dipakai API; daftar resmi juga dikirim backend sebagai
   `sourcing_type_options`. */
const PILIHAN_SOURCING = [
  { kode: "direct_smallholder", label: "Direct Smallholder" },
  { kode: "indirect_smallholder", label: "Indirect Smallholder" },
  { kode: "own_plantation", label: "Own Plantation" },
];

/* Kandidat ejaan SCDF untuk satu kombinasi District + Sub-district. */
type KandidatScdf = {
  ref_id: number; kabupaten: string; kabupaten_norm: string;
  kecamatan: string; kecamatan_norm: string; desa: string; desa_norm: string;
  district_score_pct: number; subdistrict_score_pct: number; score_pct: number;
  same_regency: boolean; dapat_dipakai: boolean; alasan: string;
};
type ScdfDipakai = Pick<KandidatScdf,
  "kabupaten" | "kabupaten_norm" | "kecamatan" | "kecamatan_norm" |
  "desa" | "desa_norm">;

const pengisi = () => {
  try { return localStorage.getItem("op-margin.pengisi") || "?"; } catch { return "?"; }
};

function paramsFilter(f: Filter) {
  const p = new URLSearchParams();
  if (f.year) p.set("tahun", f.year);
  p.set("periode", f.period);
  if (f.supplier) p.set("supplier", f.supplier);
  p.set("eudr", f.eudr);
  if (f.includeLatex) p.set("include_latex", "true");
  return p.toString();
}

function Kpi({ title, value, unit, note, onClick, active = false }: {
  title: string; value: number | string | null; unit: string; note?: string;
  onClick?: () => void; active?: boolean;
}) {
  const className = `min-w-0 rounded-sm border ${active ? "border-[#F79009] bg-[#FFFAEB]" : "border-[#E4E5E8] bg-white"} border-l-2 ${onClick ? "border-l-[#F79009] hover:bg-[#FFFAEB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#175CD3]" : "border-l-[#FF1313]"} px-4 py-3 text-left`;
  const content = (
    <>
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64676C]">{title}</p>
      <p className="mt-1 text-xl font-bold tabular-nums text-[#1D2434]">
        {value == null ? "—" : typeof value === "string" ? value
          : fmtJumlah(value)}
        <span className="ml-1 text-xs font-medium text-[#64676C]">{unit}</span>
      </p>
      {note && <p className="mt-1 text-[10px] text-[#9AA0A6]">{note}</p>}
      {onClick && <p className="mt-1 text-[10px] font-semibold text-[#B54708]">Klik untuk melihat rincian belum traceable</p>}
    </>
  );
  return onClick ? (
    <button type="button" className={`${className} w-full cursor-pointer`} onClick={onClick} aria-haspopup="dialog" aria-expanded={active}>
      {content}
    </button>
  ) : <div className={className}>{content}</div>;
}

/* --------------------------------------------------------------------------
   Tree node view: Pabrik -> T1 vendor -> T2 kolektor.
   Sumbernya DATA ASLI dari endpoint /api/traceability/tree (tiket_baris +
   Master Vendor + Master Collector), bukan lagi contoh statis. Kode tier
   sengaja dipertahankan: T1 = vendor, T2 = kolektor.
-------------------------------------------------------------------------- */
type ArahPohon = "vertikal" | "horizontal";
type TierPohon = "PABRIK" | "T1" | "T2";
type TitikPohon = { x: number; y: number };
type SimpulPohon = {
  id: string; kode: string; nama: string; tier: TierPohon; label: string;
  volume_kg: number; tickets?: number; parents?: string[];
};
type SambunganPohon = { dari: string; ke: string; volume_kg: number };
type DataPohon = {
  sumber: string; filters: Record<string, any>; years: number[];
  kode_tier: Record<string, string>; nodes: SimpulPohon[];
  edges: SambunganPohon[]; anak_t1: Record<string, string[]>;
  meta: Record<string, any>; catatan: string;
};

const WARNA_TIER: Record<TierPohon, string> = {
  PABRIK: "#14532D",
  T1: "#175CD3",
  T2: "#F79009",
};

function lebarGaris(volumeKg: number, min: number, maks: number): number {
  const rentang = maks - min || 1;
  return 1.6 + ((volumeKg - min) / rentang) * 6;
}

function posisiPohon(arah: ArahPohon, nodes: SimpulPohon[]) {
  const t1 = nodes.filter((n) => n.tier === "T1");
  const t2 = nodes.filter((n) => n.tier === "T2");
  const pos: Record<string, TitikPohon> = {};
  if (arah === "horizontal") {
    const tinggi = Math.max(620, t1.length * 64, t2.length * 54);
    pos.PABRIK = { x: 90, y: tinggi / 2 };
    t1.forEach((n, i) => {
      pos[n.id] = { x: 330, y: tinggi * (i + 1) / (t1.length + 1) };
    });
    t2.forEach((n, i) => {
      pos[n.id] = { x: 720, y: tinggi * (i + 1) / (t2.length + 1) };
    });
    return { viewBox: `0 0 1000 ${tinggi}`, pos, lebar: 1000, tinggi };
  }
  const lebar = Math.max(1000, t1.length * 170, t2.length * 120);
  pos.PABRIK = { x: lebar / 2, y: 70 };
  t1.forEach((n, i) => {
    pos[n.id] = { x: lebar * (i + 1) / (t1.length + 1), y: 220 };
  });
  t2.forEach((n, i) => {
    pos[n.id] = { x: lebar * (i + 1) / (t2.length + 1), y: 420 };
  });
  return { viewBox: `0 0 ${lebar} 520`, pos, lebar, tinggi: 520 };
}

function jalurLengkung(a: TitikPohon, b: TitikPohon, arah: ArahPohon): string {
  if (arah === "horizontal") {
    const dx = b.x - a.x;
    return `M ${a.x} ${a.y} C ${a.x + dx * 0.55} ${a.y}, ${b.x - dx * 0.55} ${b.y}, ${b.x} ${b.y}`;
  }
  const dy = b.y - a.y;
  return `M ${a.x} ${a.y} C ${a.x} ${a.y + dy * 0.55}, ${b.x} ${b.y - dy * 0.55}, ${b.x} ${b.y}`;
}

function PohonRantaiPasok({ query, aktif }: { query: string; aktif: boolean }) {
  const [arah, setArah] = useState<ArahPohon>("vertikal");
  const [batas, setBatas] = useState<number>(8);
  const [t1Terpilih, setT1Terpilih] = useState<string | null>(null);
  const url = `/api/traceability/tree${query ? `?${query}&` : "?"}batas=${batas}`;
  const pohon = useQuery<DataPohon>({
    queryKey: ["traceability-tree", query, batas],
    queryFn: () => ambilJson(url),
    enabled: aktif,
    staleTime: 60_000,
  });

  const data = pohon.data;
  const { viewBox, pos, lebar, tinggi } = useMemo(
    () => posisiPohon(arah, data?.nodes ?? []), [arah, data?.nodes]);
  const minVolume = useMemo(() => {
    const nilai = (data?.edges ?? []).map((e) => e.volume_kg);
    return nilai.length ? Math.min(...nilai) : 0;
  }, [data?.edges]);
  const maksVolume = useMemo(() => {
    const nilai = (data?.edges ?? []).map((e) => e.volume_kg);
    return nilai.length ? Math.max(...nilai) : 1;
  }, [data?.edges]);
  const t2Sorot = useMemo(
    () => new Set(t1Terpilih ? data?.anak_t1?.[t1Terpilih] ?? [] : []),
    [t1Terpilih, data?.anak_t1]);
  const sambunganSorot = useMemo<Set<string> | null>(() => {
    if (!t1Terpilih) return null;
    const hasil = new Set<string>([`PABRIK>${t1Terpilih}`]);
    for (const e of data?.edges ?? []) {
      if (e.dari === t1Terpilih) hasil.add(`${e.dari}>${e.ke}`);
    }
    return hasil;
  }, [t1Terpilih, data?.edges]);

  const anak = t1Terpilih ? data?.anak_t1?.[t1Terpilih] ?? [] : [];
  const simpulTerpilih = data?.nodes.find((n) => n.id === t1Terpilih);
  const pilihT1 = (id: string) =>
    setT1Terpilih((sebelumnya) => sebelumnya === id ? null : id);
  const padat = Math.max(data?.meta?.total_t1 ?? 0, data?.meta?.total_t2 ?? 0) > 12;

  if (!aktif) return null;
  if (pohon.isLoading) {
    return <div className="p-4"><KerangkaMuatKartu /></div>;
  }
  if (pohon.error) {
    return (
      <div className="m-4 rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
        Gagal memuat data asli: {(pohon.error as Error).message}
        <button className="ml-2 underline" onClick={() => pohon.refetch()}>Coba lagi</button>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1D2434]">Tree node view</h2>
          <p className="mt-0.5 text-xs text-[#64676C]">
            Traceability rantai pasok karet · <b>data asli</b> · Pabrik → T1 vendor → T2 kolektor
          </p>
          <p className="mt-0.5 text-[10px] text-[#9AA0A6]">
            Sumber: {data.sumber} · Tahun {data.filters.year ?? "terbaru"} · Periode {data.filters.period}
            {data.filters.supplier ? ` · Supplier ${data.filters.supplier}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#64676C]">
            T1
            <select className="rounded-sm border border-[#D1D5DB] bg-white px-1.5 py-1 text-[11px] font-normal normal-case text-[#1D2434]"
                    value={batas} onChange={(e) => { setBatas(Number(e.target.value)); setT1Terpilih(null); }}>
              <option value={4}>4 terbesar</option>
              <option value={8}>8 terbesar</option>
              <option value={12}>12 terbesar</option>
              <option value={0}>Semua</option>
            </select>
          </label>
          <button type="button"
            className={`rounded-sm px-2.5 py-1 text-[11px] font-semibold ${arah === "vertikal" ? "bg-[#1D2434] text-white" : "border border-[#E4E5E8] text-[#64676C] hover:bg-[#F8F8F8]"}`}
            onClick={() => setArah("vertikal")}>Vertikal</button>
          <button type="button"
            className={`rounded-sm px-2.5 py-1 text-[11px] font-semibold ${arah === "horizontal" ? "bg-[#1D2434] text-white" : "border border-[#E4E5E8] text-[#64676C] hover:bg-[#F8F8F8]"}`}
            onClick={() => setArah("horizontal")}>Horizontal</button>
          {t1Terpilih && (
            <button type="button" className="rounded-sm border border-[#E4E5E8] px-2.5 py-1 text-[11px] font-semibold text-[#64676C] hover:bg-[#F8F8F8]"
              onClick={() => setT1Terpilih(null)}>Reset sorotan</button>
          )}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[#64676C]">
        {(["PABRIK", "T1", "T2"] as TierPohon[]).map((tier) => (
          <span key={tier} className="flex items-center gap-1.5">
            <i className="inline-block h-3 w-3 rounded-full" style={{ background: WARNA_TIER[tier] }} />
            {tier} · {data.kode_tier[tier]}
          </span>
        ))}
        <span>Garis makin tebal = volume makin besar</span>
        <span>{data.meta.total_t1} T1 · {data.meta.total_t2} T2</span>
        {data.meta.terpotong > 0 && <span>{data.meta.terpotong} T1 lain tidak ditampilkan</span>}
      </div>

      <div className="overflow-x-auto rounded-sm border border-[#E4E5E8] bg-white p-2">
        <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet"
             className="w-full"
             style={{ height: arah === "vertikal" ? 520 : Math.min(900, tinggi),
                      minWidth: arah === "vertikal" ? Math.min(1800, lebar) : undefined }}
             role="img" aria-label="Pohon rantai pasok karet dari data asli">
          {data.edges.map((e, index) => {
            const a = pos[e.dari], b = pos[e.ke];
            if (!a || !b) return null;
            const kunci = `${e.dari}>${e.ke}`;
            const disorot = sambunganSorot?.has(kunci) ?? false;
            const redup = Boolean(t1Terpilih) && !disorot;
            return (
              <path key={kunci}
                d={jalurLengkung(a, b, arah)}
                fill="none"
                stroke={redup ? "#E4E5E8" : t1Terpilih ? "#175CD3" : "#CBD5E1"}
                strokeWidth={lebarGaris(e.volume_kg, minVolume, maksVolume)}
                strokeLinecap="round"
                opacity={redup ? 0.35 : 1}
                pathLength={index < 24 ? 1 : undefined}
                strokeDasharray={index < 24 ? "1" : undefined}
                strokeDashoffset={index < 24 ? 1 : undefined}
                className={index < 24 ? "aliran-garis-masuk" : undefined}>
                <title>{`${e.dari} → ${e.ke}: ${fmtFieldBerat(e.volume_kg, "volume_kg")} kg`}</title>
              </path>
            );
          })}
          {data.nodes.map((n) => {
            const p = pos[n.id];
            if (!p) return null;
            const radius = n.tier === "PABRIK" ? 42 : padat ? 24 : 32;
            const terpilih = n.id === t1Terpilih;
            const sorot = terpilih || t2Sorot.has(n.id);
            const redup = Boolean(t1Terpilih) && n.tier !== "PABRIK" && !sorot;
            const bolehKlik = n.tier === "T1";
            return (
              <g key={n.id}
                opacity={redup ? 0.28 : 1}
                style={{ cursor: bolehKlik ? "pointer" : "default" }}
                role={bolehKlik ? "button" : undefined}
                tabIndex={bolehKlik ? 0 : undefined}
                aria-pressed={bolehKlik ? terpilih : undefined}
                aria-label={bolehKlik ? `Sorot T2 di bawah ${n.kode}` : undefined}
                onClick={bolehKlik ? () => pilihT1(n.id) : undefined}
                onKeyDown={bolehKlik ? (e) => {
                  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pilihT1(n.id); }
                } : undefined}>
                <title>{`${n.tier} · ${n.kode} · ${n.nama} · ${fmtFieldBerat(n.volume_kg, "volume_kg")} kg`}</title>
                {sorot && <circle cx={p.x} cy={p.y} r={radius + 7}
                  fill="none" stroke="#FF1313" strokeWidth={2.5} opacity={0.95} />}
                <circle cx={p.x} cy={p.y} r={radius}
                  fill={WARNA_TIER[n.tier]} stroke="#FFFFFF" strokeWidth={3}
                  style={{ filter: sorot ? "drop-shadow(0 2px 4px rgba(29,36,52,0.25))" : undefined }} />
                <text x={p.x} y={p.y - 4} textAnchor="middle" dominantBaseline="middle"
                  fontFamily="Arial, Helvetica, sans-serif" fontSize={padat ? 9 : 11}
                  fontWeight={700} fill="#FFFFFF" pointerEvents="none">{n.label}</text>
                <text x={p.x} y={p.y + 11} textAnchor="middle" dominantBaseline="middle"
                  fontFamily="Arial, Helvetica, sans-serif" fontSize={padat ? 8 : 9}
                  fontWeight={600} fill="#FFFFFF" pointerEvents="none">
                  {fmtFieldBerat(n.volume_kg, "volume_kg")} kg
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-3 grid gap-3 text-[11px] leading-relaxed text-[#64676C] md:grid-cols-2">
        <p className="rounded-sm bg-[#F8F8F8] p-3">
          <b className="text-[#1D2434]">Interaksi.</b> Klik node <b>T1</b> untuk menyorot semua <b>T2</b> di bawahnya;
          klik lagi atau tekan <b>Reset sorotan</b> untuk kembali.{" "}
          {t1Terpilih ? (
            <>Saat ini <b>{t1Terpilih}</b> ({simpulTerpilih?.nama ?? t1Terpilih}) menyorot {anak.length} node T2
              {anak.length ? `: ${anak.join(", ")}` : ""} · volume {fmtJumlah(simpulTerpilih?.volume_kg ?? 0)} kg.</>
          ) : "Belum ada T1 dipilih."}
        </p>
        <p className="rounded-sm bg-[#F8F8F8] p-3">
          <b className="text-[#1D2434]">Catatan data.</b> {data.catatan}{" "}
          Kode tier <b>tidak ditukar</b>: <b>T1 = vendor</b>, <b>T2 = kolektor</b>. Volume pabrik{" "}
          {fmtFieldBerat(data.meta.volume_pabrik_kg, "volume_pabrik_kg")} kg; volume T1 tanpa kolektor tercatat{" "}
          {fmtFieldBerat(data.meta.volume_tanpa_kolektor_kg, "volume_tanpa_kolektor_kg")} kg.
          {data.meta.total_t2 === 0 && " Belum ada kolektor T2 yang cocok pada filter ini."}
          {data.meta.ambiguous_lane_count > 0 && ` ${data.meta.ambiguous_lane_count} lintasan memiliki beberapa kolektor cocok; volume tetap tidak digandakan.`}
        </p>
      </div>
    </div>
  );
}

export default function Traceability() {
  const [filters, setFilters] = useState<Filter>({ year: "", period: "ALL", supplier: "", eudr: "all", includeLatex: false });
  const [tab, setTab] = useState<"regions" | "actors" | "pohon">("regions");
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [opening, setOpening] = useState<Set<string>>(() => new Set());
  const [closing, setClosing] = useState<Set<string>>(() => new Set());
  const timerTutupNode = useRef<Map<string, number>>(new Map());
  const [selectedActor, setSelectedActor] = useState<string | null>(null);
  const [gapLevel, setGapLevel] = useState<TingkatGap | null>(null);
  const [gapTerpilih, setGapTerpilih] = useState<BarisGap | null>(null);
  const [koreksiGap, setKoreksiGap] = useState<any | null>(null);
  const [gapDistrict, setGapDistrict] = useState("");
  const [gapSubdistrict, setGapSubdistrict] = useState("");
  const [hasilScanGap, setHasilScanGap] = useState<any[] | null>(null);
  const [koreksiGapTersimpan, setKoreksiGapTersimpan] = useState<Record<string, any>>({});
  const [gapKoreksiSukses, setGapKoreksiSukses] = useState<any | null>(null);
  const [scanGapSedang, setScanGapSedang] = useState(false);
  const [galatScanGap, setGalatScanGap] = useState<string | null>(null);
  const [editingOrigin, setEditingOrigin] = useState<any | null>(null);
  const [targetDistrict, setTargetDistrict] = useState("");
  const [targetSubdistrict, setTargetSubdistrict] = useState("");
  const [targetRegency, setTargetRegency] = useState("");
  const [scdfDipakai, setScdfDipakai] = useState<ScdfDipakai | null>(null);
  const queryClient = useQueryClient();
  const tutupModalGap = () => {
    setGapLevel(null);
    setGapTerpilih(null);
    setKoreksiGap(null);
    setGapDistrict("");
    setGapSubdistrict("");
    setHasilScanGap(null);
    setGalatScanGap(null);
    setGapKoreksiSukses(null);
  };
  const bukaRincianGap = (row: BarisGap) => {
    setGapTerpilih(row);
    setKoreksiGap(null);
    setHasilScanGap(null);
    setGalatScanGap(null);
    setGapDistrict("");
    setGapSubdistrict("");
  };
  const tutupKoreksiGap = () => {
    setKoreksiGap(null);
    setGapDistrict("");
    setGapSubdistrict("");
  };
  const mulaiKoreksiGap = (kelompok: any) => {
    setKoreksiGap(kelompok);
    setGapDistrict(kelompok.pilihan?.kecamatan_norm || kelompok.source_key?.kecamatan_norm || "");
    setGapSubdistrict(kelompok.pilihan?.desa_norm || kelompok.source_key?.desa_norm || "");
  };
  const mulaiEditOrigin = (origin: any) => {
    const kunci = origin.source_key || {};
    setEditingOrigin(origin);
    setTargetRegency(kunci.kabupaten_norm || "");
    setTargetDistrict(origin.target_district_norm || kunci.kecamatan_norm || "");
    setTargetSubdistrict(origin.target_subdistrict_norm || kunci.desa_norm || "");
    setScdfDipakai(null);
  };
  const tutupEditOrigin = () => {
    setEditingOrigin(null);
    setTargetRegency("");
    setTargetDistrict("");
    setTargetSubdistrict("");
    setScdfDipakai(null);
  };
  const pakaiKandidatScdf = (kandidat: KandidatScdf) => {
    setTargetRegency(kandidat.kabupaten_norm);
    setTargetDistrict(kandidat.kecamatan_norm);
    setTargetSubdistrict(kandidat.desa_norm);
    setScdfDipakai({
      kabupaten: kandidat.kabupaten, kabupaten_norm: kandidat.kabupaten_norm,
      kecamatan: kandidat.kecamatan, kecamatan_norm: kandidat.kecamatan_norm,
      desa: kandidat.desa, desa_norm: kandidat.desa_norm,
    });
  };
  const pakaiRekomendasiHistoris = (rekomendasi: any) => {
    const kunci = editingOrigin?.source_key || {};
    setTargetRegency(kunci.kabupaten_norm || "");
    setTargetDistrict(editingOrigin?.target_district_norm || kunci.kecamatan_norm || "");
    setTargetSubdistrict(rekomendasi.sub_district_norm);
    setScdfDipakai(null);
  };
  const kembaliKeIndukSumber = () => {
    const kunci = editingOrigin?.source_key || {};
    setTargetRegency(kunci.kabupaten_norm || "");
    setTargetDistrict(kunci.kecamatan_norm || "");
    setTargetSubdistrict("");
    setScdfDipakai(null);
  };
  const query = paramsFilter(filters);
  const q = useQuery({
    queryKey: ["traceability", query],
    queryFn: () => ambilJson(`/api/traceability?${query}`),
  });
  const gapDetail = useQuery({
    queryKey: ["traceability-gap-detail", query, gapLevel, gapTerpilih?.path, gapTerpilih?.name],
    queryFn: () => {
      const p = new URLSearchParams(query);
      p.set("tingkat", gapLevel!);
      p.set("name", gapTerpilih!.name);
      p.set("parent_path", gapTerpilih!.path);
      return ambilJson(`/api/traceability/gap-details?${p}`);
    },
    enabled: Boolean(gapLevel && gapTerpilih),
  });
  const actors = useQuery({
    queryKey: ["traceability-actors", query],
    queryFn: () => ambilJson(`/api/traceability/actors?${query}`),
    enabled: tab === "actors",
  });
  const actorDetail = useQuery({
    queryKey: ["traceability-actor-detail", selectedActor, query],
    queryFn: () => ambilJson(`/api/traceability/actors/${encodeURIComponent(selectedActor!)}?${query}`),
    enabled: Boolean(selectedActor),
  });
  const kabupatenPilihan = targetRegency || editingOrigin?.source_key?.kabupaten_norm || "";
  const districtOptions = useQuery({
    queryKey: ["traceability-district-options", kabupatenPilihan],
    queryFn: () => {
      const p = new URLSearchParams({ kabupaten_norm: kabupatenPilihan });
      return ambilJson(`/api/traceability/locations/districts?${p}`);
    },
    enabled: Boolean(editingOrigin),
  });
  const subdistrictOptions = useQuery({
    queryKey: ["traceability-subdistrict-options", kabupatenPilihan, targetDistrict],
    queryFn: () => {
      const p = new URLSearchParams({
        kabupaten_norm: kabupatenPilihan,
        kecamatan_norm: targetDistrict || editingOrigin.source_key.kecamatan_norm,
      });
      return ambilJson(`/api/traceability/locations/subdistricts?${p}`);
    },
    enabled: Boolean(editingOrigin && targetDistrict),
  });
  const historicalRecommendations = useQuery({
    queryKey: ["traceability-origin-recommendations", selectedActor, editingOrigin?.source_key, query],
    queryFn: () => {
      const p = new URLSearchParams(query);
      p.set("source_kabupaten_norm", editingOrigin.source_key.kabupaten_norm);
      p.set("source_kecamatan_norm", editingOrigin.source_key.kecamatan_norm);
      return ambilJson(`/api/traceability/actors/${encodeURIComponent(selectedActor!)}/origin-recommendations?${p}`);
    },
    enabled: Boolean(editingOrigin && selectedActor),
  });
  const typoScdf = useQuery({
    queryKey: ["traceability-origin-typo-scdf", selectedActor, editingOrigin?.source_key],
    queryFn: () => {
      const p = new URLSearchParams({
        source_kabupaten_norm: editingOrigin.source_key.kabupaten_norm || "",
        source_kecamatan_norm: editingOrigin.source_key.kecamatan_norm || "",
        source_desa_norm: editingOrigin.source_key.desa_norm || "",
        source_kecamatan: editingOrigin.source_district || "",
        source_desa: editingOrigin.source_sub_district || "",
      });
      return ambilJson(`/api/traceability/actors/${encodeURIComponent(selectedActor!)}/origin-typo-check?${p}`);
    },
    enabled: Boolean(editingOrigin && selectedActor),
  });
  const gapKabupaten = koreksiGap?.source_key?.kabupaten_norm || "";
  const gapDistrictOptions = useQuery({
    queryKey: ["traceability-gap-district-options", gapKabupaten],
    queryFn: () => {
      const p = new URLSearchParams({ kabupaten_norm: gapKabupaten });
      return ambilJson(`/api/traceability/locations/districts?${p}`);
    },
    enabled: Boolean(koreksiGap && gapKabupaten),
  });
  const gapSubdistrictOptions = useQuery({
    queryKey: ["traceability-gap-subdistrict-options", gapKabupaten, gapDistrict],
    queryFn: () => {
      const p = new URLSearchParams({ kabupaten_norm: gapKabupaten, kecamatan_norm: gapDistrict });
      return ambilJson(`/api/traceability/locations/subdistricts?${p}`);
    },
    enabled: Boolean(koreksiGap && gapKabupaten && gapDistrict),
  });
  const kunciGrupGap = (group: any) => [
    group.source_key?.kabupaten_norm || "",
    group.source_key?.kecamatan_norm || "",
    group.source_key?.desa_norm || "",
  ].join("|");
  const simpanKoreksiGap = useMutation({
    mutationFn: ({ kelompok, target, district, row }: { kelompok: any; target: string | null; district: string; row: BarisGap }) =>
      ambilJson(`/api/traceability/gap-correction?${query}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tingkat: gapLevel,
          name: row.name,
          parent_path: row.path,
          source_kabupaten_norm: kelompok.source_key.kabupaten_norm,
          source_kecamatan_norm: kelompok.source_key.kecamatan_norm,
          source_desa_norm: kelompok.source_key.desa_norm,
          target_kabupaten_norm: kelompok.source_key.kabupaten_norm,
          target_kecamatan_norm: district,
          target_desa_norm: target,
        }),
      }),
    onSuccess: async (data: any, variables: { kelompok: any; target: string | null; district: string; row: BarisGap }) => {
      const kunci = kunciGrupGap(variables.kelompok);
      const tersimpan = {
        sebelum: `${variables.kelompok.source_kabupaten} · ${variables.kelompok.source_kecamatan} · ${variables.kelompok.source_desa}`,
        sesudah: data.target
          ? `${data.target.kabupaten} · ${data.target.kecamatan} · ${data.target.desa}`
          : "Pemetaan dihapus",
        dihapus: !variables.target,
        dry_kg: variables.kelompok.dry_kg,
        ticket_lines: variables.kelompok.ticket_lines,
      };
      setKoreksiGapTersimpan((saatIni) => {
        const berikutnya = { ...saatIni };
        if (tersimpan.dihapus) delete berikutnya[kunci];
        else berikutnya[kunci] = tersimpan;
        return berikutnya;
      });
      setGapKoreksiSukses(tersimpan);
      if (!tersimpan.dihapus) {
        setHasilScanGap((saatIni) => saatIni?.map((hasil) =>
          kunciGrupGap(hasil.group) === kunci
            ? { ...hasil, pemetaan_tersimpan: tersimpan } : hasil) ?? null);
      }
      setGalatScanGap(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["traceability"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-gap-detail"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actors"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actor-detail"] }),
      ]);
      tutupKoreksiGap();
    },
    onError: (error: unknown) => setGalatScanGap((error as Error).message || "Koreksi tidak tersimpan."),
  });
  const scanSalahKetikGap = async (kelompok: any[]) => {
    if (gapLevel !== "Desa/Kelurahan") return;
    setScanGapSedang(true);
    setGalatScanGap(null);
    setGapKoreksiSukses(null);
    setHasilScanGap(null);
    try {
      const hasil: any[] = [];
      for (let i = 0; i < kelompok.length; i += 4) {
        const batch = kelompok.slice(i, i + 4);
        const temuan = await Promise.all(batch.map(async (group) => {
          const k = group.source_key || {};
          if (!k.kabupaten_norm || !k.kecamatan_norm || !k.desa_norm) {
            return { group, check: { status: "sumber_tidak_lengkap", candidates: [] } };
          }
          const p = new URLSearchParams({
            source_kabupaten_norm: k.kabupaten_norm,
            source_kecamatan_norm: k.kecamatan_norm,
            source_desa_norm: k.desa_norm,
            source_kecamatan: group.source_kecamatan || "",
            source_desa: group.source_desa || "",
          });
          const check = await ambilJson(`/api/traceability/actors/TRACEABILITY-GAP/origin-typo-check?${p}`);
          return { group, row: group.scan_row ?? gapTerpilih, check };
        }));
        hasil.push(...temuan);
      }
      setHasilScanGap(hasil);
    } catch (e) {
      setGalatScanGap((e as Error).message || "Gagal memindai ejaan wilayah.");
    } finally {
      setScanGapSedang(false);
    }
  };
  const scanSeluruhSubdistrict = async () => {
    if (gapLevel !== "Desa/Kelurahan") return;
    setScanGapSedang(true);
    setGalatScanGap(null);
    setHasilScanGap(null);
    try {
      const semuaKelompok: any[] = [];
      for (let i = 0; i < gapRows.length; i += 4) {
        const batch = gapRows.slice(i, i + 4);
        const rincian = await Promise.all(batch.map(async (row) => {
          const p = new URLSearchParams(query);
          p.set("tingkat", "Desa/Kelurahan");
          p.set("name", row.name);
          p.set("parent_path", row.path);
          p.set("batas_tiket", "1");
          return { row, detail: await ambilJson(`/api/traceability/gap-details?${p}`) };
        }));
        for (const { row, detail } of rincian) {
          for (const group of detail.kelompok ?? []) semuaKelompok.push({ ...group, scan_row: row });
        }
      }
      setScanGapSedang(false);
      await scanSalahKetikGap(semuaKelompok);
    } catch (e) {
      setGalatScanGap((e as Error).message || "Gagal memuat wilayah untuk dipindai.");
      setScanGapSedang(false);
    }
  };
  const setujuiSaranGap = (group: any, kandidat: KandidatScdf, row: BarisGap | null = gapTerpilih) => {
    const konfirmasi = window.confirm(
      `Setujui koreksi lokasi ini?\n\nSebelum: ${group.source_kecamatan} · ${group.source_desa}`
      + `\nSesudah: ${kandidat.kecamatan} · ${kandidat.desa}`
      + `\nSkor kemiripan: ${kandidat.score_pct}% · Dry terdampak: ${fmtFieldBerat(group.dry_kg, "dry_kg")} kg`
      + "\n\nData intake asli tidak diubah; hanya pemetaan traceability yang disimpan.");
    if (konfirmasi && row) simpanKoreksiGap.mutate({
      kelompok: group, target: kandidat.desa_norm, district: kandidat.kecamatan_norm, row,
    });
  };

  const simpanKoreksi = useMutation({
    mutationFn: ({ origin, target }: { origin: any; target: string | null }) =>
      ambilJson(`/api/traceability/actors/${encodeURIComponent(selectedActor!)}/origin-correction?${query}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_kabupaten_norm: origin.source_key.kabupaten_norm,
          source_kecamatan_norm: origin.source_key.kecamatan_norm,
          source_desa_norm: origin.source_key.desa_norm,
          target_kabupaten_norm: targetRegency || origin.source_key.kabupaten_norm,
          target_kecamatan_norm: targetDistrict || origin.source_key.kecamatan_norm,
          target_desa_norm: target,
        }),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["traceability"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actors"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actor-detail"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-origin-recommendations"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-origin-typo-scdf"] }),
      ]);
      tutupEditOrigin();
    },
  });
  const imporMapping = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return ambilJson("/api/traceability/unmapped/import", { method: "POST", body: form });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["traceability"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actors"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actor-detail"] }),
      ]);
    },
  });
  const simpanSourcing = useMutation({
    mutationFn: ({ kode, nilai }: { kode: string; nilai: string }) =>
      ambilJson(`/api/traceability/actors/${encodeURIComponent(kode)}/sourcing-type`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourcing_type: nilai, pengisi: pengisi() }),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["traceability-actors"] }),
        queryClient.invalidateQueries({ queryKey: ["traceability-actor-detail"] }),
      ]);
    },
  });
  const hapusPemetaan = (origin: any) => {
    if (window.confirm("Hapus pemetaan District/Sub-district ini? Data intake tetap tersimpan dan status kembali mengikuti pencocokan asli.")) {
      simpanKoreksi.mutate({ origin, target: null });
    }
  };
  useEffect(() => {
    if (!filters.year && q.data?.year) setFilters((f) => ({ ...f, year: String(q.data.year) }));
  }, [filters.year, q.data?.year]);
  useEffect(() => () => {
    timerTutupNode.current.forEach((timer) => window.clearTimeout(timer));
    timerTutupNode.current.clear();
  }, []);

  const opsiDistrict: any[] = districtOptions.data?.options ?? [];
  const districtAda = !targetDistrict || opsiDistrict.some((o) => o.value === targetDistrict);
  const opsiSubdistrict: any[] = subdistrictOptions.data?.options ?? [];
  const subdistrictAda = !targetSubdistrict || opsiSubdistrict.some((o) => o.value === targetSubdistrict);
  const opsiDistrictGap: any[] = gapDistrictOptions.data?.options ?? [];
  const districtGapAda = !gapDistrict || opsiDistrictGap.some((o) => o.value === gapDistrict);
  const opsiSubdistrictGap: any[] = gapSubdistrictOptions.data?.options ?? [];
  const subdistrictGapAda = !gapSubdistrict || opsiSubdistrictGap.some((o) => o.value === gapSubdistrict);
  const exportQuery = useMemo(() => `${query}${query ? "&" : ""}format=xlsx`, [query]);
  const unmappedQuery = query;
  const toggle = (key: string, jumlahAnak: number) => {
    const animasikan = jumlahAnak <= 40;
    const tutupSedangBerjalan = closing.has(key);
    if (open.has(key) && !tutupSedangBerjalan) {
      setOpening((previous) => {
        const next = new Set(previous);
        next.delete(key);
        for (const cabang of next) if (cabang.startsWith(`${key}/`)) next.delete(cabang);
        return next;
      });
      if (!animasikan) {
        setOpen((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
        return;
      }
      setClosing((previous) => new Set(previous).add(key));
      const timerLama = timerTutupNode.current.get(key);
      if (timerLama !== undefined) window.clearTimeout(timerLama);
      const timer = window.setTimeout(() => {
        setOpen((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
        setClosing((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
        timerTutupNode.current.delete(key);
      }, 180);
      timerTutupNode.current.set(key, timer);
      return;
    }
    const timer = timerTutupNode.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    timerTutupNode.current.delete(key);
    setClosing((previous) => {
      const next = new Set(previous);
      next.delete(key);
      return next;
    });
    setOpen((previous) => new Set(previous).add(key));
    setOpening((previous) => {
      const next = new Set(previous);
      if (animasikan) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const renderNodes = (nodes: Wilayah[], depth = 0, prefix = ""): ReactNode[] => nodes.flatMap((node) => {
    const key = `${prefix}/${node.name}`;
    const hasChildren = node.children?.length > 0;
    const expanded = open.has(key);
    const animasiCabang = nodes.length <= 40
      ? closing.has(prefix) ? "node-pohon-tutup" : opening.has(prefix) ? "node-pohon-buka" : ""
      : "";
    const row = (
      <tr key={key} className={`border-b border-[#EDEFF2] hover:bg-[#FAFAFA] ${animasiCabang}`}>
        <td className="py-2 pr-2">
          <div className="flex items-center gap-1.5" style={{ paddingLeft: `${depth * 18}px` }}>
            {hasChildren ? (
              <button aria-label={expanded ? "Tutup wilayah" : "Buka wilayah"}
                      className="w-5 h-5 text-[#64676C]" onClick={() => toggle(key, node.children.length)}>
                {expanded ? "▾" : "▸"}
              </button>
            ) : <span className="w-5" />}
            <span className={depth === 0 ? "font-semibold text-[#1D2434]" : "text-[#374151]"}>{node.name}</span>
            <span className="ml-1 text-[9px] uppercase tracking-wide text-[#9AA0A6]">{node.level}</span>
          </div>
        </td>
        <td className="px-2 font-mono text-[#9AA0A6]">{node.code || "—"}</td>
        <td className="px-2 text-right font-mono">{fmtFieldBerat(node.dry_mt, "dry_mt")}</td>
        <td className="px-2 text-right font-mono">{fmtFieldBerat(node.traceable_mt, "traceable_mt")}</td>
        <td className="px-2 text-right font-mono">{node.traceability_pct == null ? "—" : `${fmtPersen(node.traceability_pct)}%`}</td>
        <td className="px-2 text-right font-mono">{fmtJumlah(node.ticket_lines)}</td>
        <td className="px-2"><span className={`rounded-sm px-1.5 py-0.5 text-[10px] ${node.traceability_status === "traceable" ? "bg-[#ECFDF3] text-[#027A48]" : node.traceability_status === "partial" ? "bg-[#FFFAEB] text-[#B54708]" : "bg-[#FEF3F2] text-[#B42318]"}`}>{node.traceability_status === "traceable" ? "Traceable" : node.traceability_status === "partial" ? "Partial" : "Unmatched"}</span></td>
      </tr>
    );
    return hasChildren && expanded ? [row, ...renderNodes(node.children, depth + 1, key)] : [row];
  });

  const d = q.data;
  const k = d?.kpis ?? {};
  const wilayah = d?.wilayah ?? [];
  const regencyGaps = daftarBelumTraceable(wilayah, "Kabupaten/Kota");
  const districtGaps = daftarBelumTraceable(wilayah, "Kecamatan");
  const subdistrictGaps = daftarBelumTraceable(wilayah, "Desa/Kelurahan");
  const gapRows = gapLevel ? daftarBelumTraceable(wilayah, gapLevel) : [];
  const totalGapMt = gapRows.reduce((sum, row) => sum + row.untraceable_mt, 0);
  const gapNote = (traceableMt: number | null | undefined, gaps: BarisGap[]) => {
    const remaining = Math.max(0, (k.dry_mt ?? 0) - (traceableMt ?? 0));
    return `${fmtJumlah(traceableMt ?? 0)} MT traceable${gaps.length ? ` · ${fmtJumlah(remaining)} MT belum` : ""}`;
  };
  const actorRows = actors.data?.baris ?? [];
  const maxActorDry = actorRows.reduce((max: number, row: any) => Math.max(max, Number(row.period_turnover_mt) || 0), 0);
  const downloadUrl = (path: string, queryString: string) => urlApi(`${path}${queryString ? `?${queryString}` : ""}`);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1D2434]">Traceability</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className={kelasTombol} href={downloadUrl("/api/traceability", exportQuery)}>⬇ Ekspor Excel</a>
          <a className="inline-flex items-center rounded-sm border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-semibold text-[#374151] hover:bg-[#F8F8F8]"
             href={downloadUrl("/api/traceability/unmapped", unmappedQuery)}>⬇ Unduh belum termapping</a>
          <label className={`inline-flex cursor-pointer items-center rounded-sm border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-semibold text-[#374151] hover:bg-[#F8F8F8] ${imporMapping.isPending ? "pointer-events-none opacity-60" : ""}`}>
            <input className="sr-only" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={imporMapping.isPending}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) imporMapping.mutate(file);
                e.currentTarget.value = "";
              }} />
            {imporMapping.isPending ? "Mengunggah…" : "⬆ Unggah hasil mapping"}
          </label>
        </div>
      </div>
      <div aria-live="polite" className="text-xs">
        {imporMapping.isSuccess && <p className="mt-1 rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-3 py-2 text-[#027A48]">{imporMapping.data.pesan} {imporMapping.data.baris_mapping_diisi} baris Excel terisi; {imporMapping.data.lokasi_dipetakan} lokasi unik diproses, {imporMapping.data.baris_direvisi} koreksi direvisi ({imporMapping.data.koreksi_baru} baru, {imporMapping.data.koreksi_diperbarui} diperbarui, {imporMapping.data.koreksi_tidak_berubah} sudah sama).</p>}
        {imporMapping.error && <p className="mt-1 whitespace-pre-line rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B42318]">{(imporMapping.error as Error).message}</p>}
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <div>
          <label className={kelasLabel}>Tahun</label>
          <select className={kelasInput} value={filters.year} onChange={(e) => setFilters({ ...filters, year: e.target.value })}>
            {(d?.years ?? []).map((y: number) => <option key={y} value={y}>{y}</option>)}
            {!d?.years?.length && <option value="">—</option>}
          </select>
        </div>
        <div>
          <label className={kelasLabel}>Periode</label>
          <select className={kelasInput} value={filters.period} onChange={(e) => setFilters({ ...filters, period: e.target.value })}>
            {PERIODE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div>
          <label className={kelasLabel}>Supplier</label>
          <select className={kelasInput} value={filters.supplier} onChange={(e) => setFilters({ ...filters, supplier: e.target.value })}>
            <option value="">Semua supplier</option>
            {(d?.suppliers ?? []).map((v: any) => <option key={v.kode} value={v.kode}>{v.nama} ({v.kode})</option>)}
          </select>
        </div>
        <div>
          <label className={kelasLabel}>EUDR</label>
          <select className={kelasInput} value={filters.eudr} onChange={(e) => setFilters({ ...filters, eudr: e.target.value })}>
            <option value="all">Semua item</option><option value="eudr">EUDR / TTSR</option><option value="non_eudr">Non-EUDR</option>
          </select>
        </div>
        <label className="flex items-center gap-2 self-end rounded-sm border border-[#E4E5E8] bg-white px-3 py-2.5 text-xs text-[#374151]">
          <input type="checkbox" checked={filters.includeLatex} onChange={(e) => setFilters({ ...filters, includeLatex: e.target.checked })} />
          Sertakan LATEX OP
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi title="Dry volume" value={k.dry_mt} unit="MT" />
        <Kpi title="Traceable · Regency" value={k.trace_reg_pct} unit="%"
          note={gapNote(k.trace_reg_mt, regencyGaps)} onClick={regencyGaps.length ? () => setGapLevel("Kabupaten/Kota") : undefined}
          active={gapLevel === "Kabupaten/Kota"} />
        <Kpi title="Traceable · District" value={k.trace_kec_pct} unit="%"
          note={gapNote(k.trace_kec_mt, districtGaps)} onClick={districtGaps.length ? () => setGapLevel("Kecamatan") : undefined}
          active={gapLevel === "Kecamatan"} />
        <Kpi title="Traceable · Sub-district" value={k.trace_desa_pct} unit="%"
          note={gapNote(k.trace_desa_mt, subdistrictGaps)} onClick={subdistrictGaps.length ? () => setGapLevel("Desa/Kelurahan") : undefined}
          active={gapLevel === "Desa/Kelurahan"} />
        <Kpi title="Validated tickets" value={k.tickets} unit="tickets" note={`${fmtJumlah(k.regencies ?? 0)} regencies`} />
      </div>

      <div className="rounded-sm border border-[#E4E5E8] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E5E8] px-4 py-3">
          <div className="flex gap-1">
            <button onClick={() => setTab("regions")} className={`rounded-sm px-3 py-1.5 text-xs font-semibold ${tab === "regions" ? "bg-[#1D2434] text-white" : "text-[#64676C] hover:bg-[#F8F8F8]"}`}>Regional Traceability</button>
            <button onClick={() => setTab("actors")} className={`rounded-sm px-3 py-1.5 text-xs font-semibold ${tab === "actors" ? "bg-[#1D2434] text-white" : "text-[#64676C] hover:bg-[#F8F8F8]"}`}>Supplier Actors</button>
            <button onClick={() => setTab("pohon")} title="Traceability rantai pasok karet" className={`rounded-sm px-3 py-1.5 text-xs font-semibold ${tab === "pohon" ? "bg-[#1D2434] text-white" : "text-[#64676C] hover:bg-[#F8F8F8]"}`}>Tree node view</button>
          </div>
          {d?.settings && <div className="flex gap-3 text-[10px] text-[#64676C]"><span>Accounting: <b className="text-[#374151]">{d.settings.accounting}</b></span><span>Scope: <b className="text-[#374151]">{d.settings.scope}</b></span></div>}
        </div>

        {tab === "regions" ? (
          <div className="max-h-[580px] overflow-auto">
            <table className="w-full min-w-[850px] text-xs">
              <thead className="sticky top-0 z-10 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]">
                <tr><th className="py-2 pl-4">Region / hierarchy</th><th className="px-2">Code</th><th className="px-2 text-right">Dry (MT)</th><th className="px-2 text-right">Traceable (MT)</th><th className="px-2 text-right">Traceability</th><th className="px-2 text-right">Ticket lines</th><th className="px-2">SCDF status</th></tr>
              </thead>
              <tbody>
                {(d?.wilayah ?? []).length ? renderNodes(d.wilayah) : <tr><td colSpan={7} className="px-4 py-8 text-center text-[#9AA0A6]">Tidak ada tiket tervalidasi untuk filter ini.</td></tr>}
              </tbody>
            </table>
          </div>
        ) : tab === "actors" ? (
          <div className="max-h-[580px] overflow-auto">
            {actors.error && <p className="m-4 rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(actors.error as Error).message}</p>}
            {simpanSourcing.error && <p className="m-4 rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">Gagal menyimpan sourcing type: {(simpanSourcing.error as Error).message}</p>}
            <table className="w-full min-w-[1180px] text-xs">
              <thead className="sticky top-0 z-10 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]">
                <tr>
                  <th className="py-2 pl-4">ID</th><th className="px-2">Name</th><th className="px-2">Tier</th><th className="px-2">Collector</th>
                  <th className="px-2">Type</th><th className="px-2">Terminal</th><th className="px-2">Period turnover</th>
                  <th className="px-2">Sourcing types</th><th className="px-2">Country</th><th className="px-2">Regency</th>
                  <th className="px-2">District</th><th className="px-2">Source from</th><th className="px-2 pr-4">Sell to</th>
                </tr>
              </thead>
              <tbody>
                {actorRows.map((a: any) => {
                  const barWidth = maxActorDry > 0 ? Math.max(3, Number(a.period_turnover_mt) / maxActorDry * 100) : 0;
                  return <Fragment key={a.supplier_code}>
                  <tr className="border-b border-[#EDEFF2] hover:bg-[#FAFAFA]">
                    <td className="py-3 pl-4 font-mono text-[#64676C]">{a.supplier_code}</td>
                    <td className="px-2">
                      <button className="text-left font-semibold text-[#1D2434] underline decoration-dotted underline-offset-2 hover:text-[#B91C1C]" onClick={() => setSelectedActor(a.supplier_code)}>{a.supplier}</button>
                    </td>
                    <td className="px-2">{a.tier ? <span className="rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] px-1.5 py-0.5 font-mono text-[10px] text-[#1D2434]">{a.tier}</span> : "—"}</td>
                    <td className="px-2">{a.collector_code
                      ? <><span className="font-mono text-[#1D2434]">{a.collector_code}</span><span className="block text-[10px] text-[#64676C]">{a.collector_name || "—"}</span></>
                      : <span className="text-[#9AA0A6]">—</span>}</td>
                    <td className="px-2">{a.activity_type || "—"}</td>
                    <td className="px-2 text-[#9AA0A6]">{a.terminal_status || "—"}</td>
                    <td className="px-2"><div className="min-w-[115px]"><div className="flex justify-between gap-2 font-mono"><span>{fmtFieldBerat(a.period_turnover_mt, "period_turnover_mt")} MT</span><span className="text-[#9AA0A6]">{fmtJumlah(a.tickets)} tk</span></div><div className="mt-1 h-1.5 rounded bg-[#EDEFF2]"><div className="h-1.5 rounded bg-[#FF1313]" style={{ width: `${barWidth}%` }} /></div></div></td>
                    <td className="px-2">
                      <select
                        className="w-full min-w-[160px] rounded-sm border border-[#D1D5DB] bg-white px-1.5 py-1 text-[11px] text-[#1D2434] disabled:opacity-60"
                        value={a.sourcing_type_code || ""}
                        disabled={simpanSourcing.isPending}
                        onChange={(e) => simpanSourcing.mutate({ kode: a.supplier_code, nilai: e.target.value })}
                        aria-label={`Sourcing type ${a.supplier_code}`}>
                        <option value="">Belum diisi</option>
                        {(actors.data?.sourcing_type_options ?? PILIHAN_SOURCING).map(
                          (o: { kode: string; label: string }) =>
                            <option key={o.kode} value={o.kode}>{o.label}</option>)}
                      </select>
                      {!a.sourcing_type_code && a.sourcing_type !== "Belum diklasifikasi" && <span className="mt-0.5 block text-[9px] text-[#9AA0A6]">Master Vendor: {a.sourcing_type}</span>}
                      {a.is_direct_producer && <span className="ml-1 text-[9px] text-[#9AA0A6]">*</span>}
                    </td>
                    <td className="px-2">{a.country || "—"}</td><td className="px-2">{a.regency || "—"}</td><td className="px-2">{a.district || "—"}</td>
                    <td className="px-2">{a.source_from ? `${a.source_from} lokasi` : "—"}</td><td className="px-2 pr-4 text-[#9AA0A6]">Tidak tercatat</td>
                  </tr>
                  </Fragment>;
                })}
                {!actors.isLoading && !(actors.data?.baris?.length) && <tr><td colSpan={13} className="px-4 py-8 text-center text-[#9AA0A6]">Tidak ada aktor untuk filter ini.</td></tr>}
              </tbody>
            </table>
            <p className="px-4 py-2 text-[10px] leading-relaxed text-[#9AA0A6]">Tier T1 dipakai untuk vendor; T2 dipakai saat ada kolektor berafiliasi ke vendor itu yang desanya cocok dengan desa Asal Getah. Kolektor tidak dibuat baris terpisah: desa, kolektor, dan vendor dihitung sebagai satu supplier actor (satu rantai). Rantai ini inferensi dari data intake, bukan catatan transaksi jual-beli. Terminal dan tujuan penjualan tidak tercatat di intake/master. Klik nama supplier untuk melihat rincian Asal Getah. Sourcing types diisi langsung dari dropdown (Direct Smallholder / Indirect Smallholder / Own Plantation); bila belum diisi, klasifikasi Master Vendor dipakai sebagai fallback. Supplier class di detail berbasis Dry (MT) per supplier per bulan; ringkasan distribusi kelas tersedia di menu Master Vendor. * Flag produsen langsung bersifat sementara.</p>
          </div>
        ) : (
          <PohonRantaiPasok query={query} aktif={tab === "pohon"} />
        )}
      </div>
      {gapLevel && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#101828]/55 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) tutupModalGap(); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="traceability-gap-title" className="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-sm border border-[#E4E5E8] bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#E4E5E8] px-5 py-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B54708]">Traceability gap</p>
                <h3 id="traceability-gap-title" className="mt-1 text-lg font-bold text-[#1D2434]">Data belum traceable · {gapLevel}</h3>
                <p className="mt-1 text-xs text-[#64676C]">Menampilkan wilayah pada tingkat KPI ini yang masih memiliki volume Dry belum cocok dengan referensi SCDF.</p>
              </div>
              <button aria-label="Tutup rincian belum traceable" onClick={tutupModalGap} className="rounded-sm border border-[#E4E5E8] px-2.5 py-1 text-lg leading-none text-[#64676C] hover:bg-[#F8F8F8]">×</button>
            </div>
            <div className="overflow-auto p-5">
              {q.isLoading && <p className="py-8 text-center text-sm text-[#64676C]">Memuat wilayah…</p>}
              {!q.isLoading && !gapTerpilih && (
                <>
                  {gapLevel === "Desa/Kelurahan" && <section data-uji="scan-salah-ketik-gap" className="mb-3 rounded-sm border border-[#B2CCFF] bg-[#EFF8FF] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div><h4 className="text-xs font-bold text-[#1849A9]">Scan for mistyped Sub-district</h4>
                        <p className="mt-0.5 text-[10px] text-[#475467]">Pindai seluruh sub-district yang belum traceable, bandingkan ejaannya dengan SCDF, lalu tinjau dan setujui rekomendasi sebelum koreksi disimpan.</p></div>
                      <button type="button" className="rounded-sm bg-[#175CD3] px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50" disabled={scanGapSedang || !gapRows.length}
                        onClick={scanSeluruhSubdistrict}>{scanGapSedang ? "Memindai semua sub-district…" : hasilScanGap ? "Scan ulang semua" : "Scan for mistyped"}</button>
                    </div>
                    {galatScanGap && <p role="alert" className="mt-2 text-[10px] text-[#B42318]">{galatScanGap}</p>}
                    {gapKoreksiSukses && <div role="status" className="mt-2 rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-3 py-2 text-[10px] text-[#027A48]">
                      <b>✓ {gapKoreksiSukses.dihapus ? "Pemetaan dihapus." : "Pemetaan tersimpan dan diterapkan."}</b> {gapKoreksiSukses.sebelum} → {gapKoreksiSukses.sesudah} · {fmtJumlah(gapKoreksiSukses.ticket_lines)} baris tiket · {fmtFieldBerat(gapKoreksiSukses.dry_kg, "dry_kg")} kg. Data intake asli tetap tidak diubah; KPI dan daftar gap diperbarui.
                    </div>}
                    {hasilScanGap && <div className="mt-3 space-y-2">
                      <p className="text-[10px] font-semibold text-[#344054]">Hasil scan: {fmtJumlah(hasilScanGap.filter((hasil) => (hasil.check.candidates ?? []).some((k: KandidatScdf) => k.same_regency)).length)} dari {fmtJumlah(hasilScanGap.length)} kombinasi memiliki kandidat pada Kabupaten/Kota yang sama.</p>
                      {hasilScanGap.map(({ group, row, check, pemetaan_tersimpan }) => {
                        const kandidat = (check.candidates ?? []).find((k: KandidatScdf) => k.same_regency) as KandidatScdf | undefined;
                        const pemetaan = pemetaan_tersimpan || koreksiGapTersimpan[kunciGrupGap(group)]
                          || (group.manual_correction && group.target_saat_ini ? {
                            sesudah: `${group.target_saat_ini.kabupaten} · ${group.target_saat_ini.kecamatan} · ${group.target_saat_ini.desa}`,
                            ticket_lines: group.ticket_lines, dry_kg: group.dry_kg,
                          } : null);
                        return <div key={`${row?.path}/${JSON.stringify(group.source_key)}`} className="rounded-sm border border-[#D1D5DB] bg-white p-2 text-[10px]">
                          <p><b>Sebelum:</b> {group.source_kabupaten} · {group.source_kecamatan} · {group.source_desa} <span className="text-[#667085]">({fmtFieldBerat(group.dry_kg, "dry_kg")} kg; {fmtJumlah(group.ticket_lines)} baris)</span></p>
                          {kandidat ? <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded bg-[#F8F9FC] px-2 py-1">
                            <span><b>Sesudah (saran):</b> {kandidat.kabupaten} · {kandidat.kecamatan} · {kandidat.desa} <span className="text-[#667085]">· Skor kemiripan {fmtPersen(kandidat.score_pct)}%</span></span>
                            {pemetaan ? <span className="rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-2 py-1 font-semibold text-[#027A48]">
                              ✓ Pemetaan tersimpan{pemetaan.sesudah ? ` · ${pemetaan.sesudah}` : ""}
                            </span> : <button type="button" className="rounded-sm border border-[#175CD3] px-2 py-1 font-semibold text-[#175CD3] disabled:opacity-50" disabled={simpanKoreksiGap.isPending}
                              onClick={() => setujuiSaranGap(group, kandidat, row)}>{simpanKoreksiGap.isPending ? "Menyimpan…" : "Setujui & terapkan"}</button>}
                          </div> : <p className="mt-1 text-[#667085]">{check.status === "cocok" ? "Nama sudah ada di SCDF; telusuri kemungkinan gap pada parent atau data tiket." : "Tidak ada kandidat aman pada Kabupaten/Kota yang sama; lakukan koreksi manual."}</p>}
                        </div>;
                      })}
                    </div>}
                  </section>}
                  <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#475467]">
                    <span>Wilayah belum traceable: <b>{fmtJumlah(gapRows.length)}</b></span>
                    <span>Volume belum traceable: <b className="font-mono">{fmtJumlah(totalGapMt)} MT</b></span>
                    <span>Filter mengikuti tahun, periode, supplier, EUDR, dan LATEX OP di halaman.</span>
                  </div>
                  <div className="max-h-[55vh] overflow-auto rounded-sm border border-[#E4E5E8]">
                    <table className="w-full min-w-[950px] text-xs">
                      <thead className="sticky top-0 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]">
                        <tr><th className="py-2 pl-3">Wilayah ({gapLevel})</th><th className="px-2">Parent wilayah</th><th className="px-2 text-right">Dry (MT)</th><th className="px-2 text-right">Traceable (MT)</th><th className="px-2 text-right">Belum traceable (MT)</th><th className="px-2 text-right">Traceability</th><th className="px-2 text-right">Ticket lines</th><th className="px-2 pr-3">Aksi</th></tr>
                      </thead>
                      <tbody>
                        {gapRows.map((row, index) => (
                          <tr key={`${row.path}/${row.name}/${index}`} className="border-t border-[#EDEFF2]">
                            <td className="py-2 pl-3 font-semibold text-[#1D2434]">{row.name}</td>
                            <td className="px-2 text-[#64676C]">{row.path}</td>
                            <td className="px-2 text-right font-mono">{fmtFieldBerat(row.dry_mt, "dry_mt")}</td>
                            <td className="px-2 text-right font-mono">{fmtFieldBerat(row.traceable_mt, "traceable_mt")}</td>
                            <td className="px-2 text-right font-mono font-semibold text-[#B54708]">{fmtFieldBerat(row.untraceable_mt, "untraceable_mt")}</td>
                            <td className="px-2 text-right font-mono">{row.traceability_pct == null ? "—" : `${fmtPersen(row.traceability_pct)}%`}</td>
                            <td className="px-2 text-right font-mono">{fmtJumlah(row.ticket_lines)}</td>
                            <td className="px-2 pr-3"><button type="button" data-uji="tombol-rincian-gap" className="rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-[10px] font-semibold text-[#344054] hover:bg-[#F2F4F7]" onClick={() => bukaRincianGap(row)}>Lihat tiket & perbaiki</button></td>
                          </tr>
                        ))}
                        {!gapRows.length && <tr><td colSpan={8} className="py-8 text-center text-[#9AA0A6]">Tidak ada data belum traceable pada filter saat ini.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[#64676C]">Wilayah ditampilkan sebagaimana tercatat/tercocokkan pada data Traceability. Rincian ini tidak menebak provinsi atau lokasi dari Asal Getah. Klik <b>Lihat tiket & perbaiki</b> untuk melihat ticket_no penyebab gap dan memilih padanan SCDF; alur Supplier Actors serta unduhan belum termapping tetap tersedia.</p>
                </>
              )}
              {!q.isLoading && gapTerpilih && (
                <div data-uji="rincian-gap" className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] px-3 py-2">
                    <div>
                      <button type="button" className="text-[10px] font-semibold text-[#475467] underline decoration-dotted underline-offset-2" onClick={() => { setGapTerpilih(null); tutupKoreksiGap(); }}>← Kembali ke daftar wilayah</button>
                      <h4 className="mt-1 text-sm font-bold text-[#1D2434]">{gapTerpilih.name} · {gapLevel}</h4>
                      <p className="mt-0.5 text-[10px] text-[#64676C]">Parent: {gapTerpilih.path} · Belum traceable: <b className="font-mono">{fmtFieldBerat(gapTerpilih.untraceable_mt, "untraceable_mt")} MT</b> · {fmtJumlah(gapTerpilih.ticket_lines)} ticket lines</p>
                      <p className="mt-0.5 text-[10px] text-[#64676C]">Filter mengikuti tahun, periode, supplier, EUDR, dan LATEX OP di halaman.</p>
                    </div>
                  </div>
                  {gapDetail.isLoading && <p className="py-6 text-center text-sm text-[#64676C]">Memuat baris tiket dan kombinasi sumber…</p>}
                  {gapDetail.error && <p className="rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(gapDetail.error as Error).message}</p>}
                  {gapDetail.data && (() => {
                    const detail = gapDetail.data;
                    const kelompok: any[] = detail.kelompok ?? [];
                    return <>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#475467]">
                        <span>Kombinasi sumber: <b>{fmtJumlah(detail.jumlah_kelompok)}</b></span>
                        <span>Dry belum traceable: <b className="font-mono">{fmtFieldBerat(detail.dry_kg, "dry_kg")} kg</b></span>
                        <span>Baris tiket: <b className="font-mono">{fmtJumlah(detail.ticket_lines)}</b> · Ticket No: <b className="font-mono">{fmtJumlah(detail.tickets)}</b></span>
                      </div>
                      {gapLevel === "Desa/Kelurahan" && <section data-uji="scan-salah-ketik-gap" className="rounded-sm border border-[#B2CCFF] bg-[#EFF8FF] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div><h5 className="text-xs font-bold text-[#1849A9]">Scan for mistyped Sub-district</h5>
                            <p className="mt-0.5 text-[10px] text-[#475467]">Bandingkan semua kombinasi sumber di wilayah ini dengan referensi SCDF. Saran tidak diterapkan otomatis; setiap perbaikan perlu persetujuan.</p></div>
                          <button type="button" className="rounded-sm bg-[#175CD3] px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50" disabled={scanGapSedang || !kelompok.length}
                            onClick={() => scanSalahKetikGap(kelompok)}>{scanGapSedang ? "Memindai…" : hasilScanGap ? "Scan ulang" : "Scan for mistyped"}</button>
                        </div>
                        {galatScanGap && <p role="alert" className="mt-2 text-[10px] text-[#B42318]">{galatScanGap}</p>}
                        {gapKoreksiSukses && <div role="status" className="mt-2 rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-3 py-2 text-[10px] text-[#027A48]">
                          <b>✓ {gapKoreksiSukses.dihapus ? "Pemetaan dihapus." : "Pemetaan tersimpan dan diterapkan."}</b> {gapKoreksiSukses.sebelum} → {gapKoreksiSukses.sesudah} · {fmtJumlah(gapKoreksiSukses.ticket_lines)} baris tiket · {fmtFieldBerat(gapKoreksiSukses.dry_kg, "dry_kg")} kg. Data intake asli tetap tidak diubah; KPI dan daftar gap diperbarui.
                        </div>}
                        {hasilScanGap && <div className="mt-3 space-y-2">
                          <p className="text-[10px] font-semibold text-[#344054]">Hasil: {fmtJumlah(hasilScanGap.filter((hasil) => (hasil.check.candidates ?? []).some((k: KandidatScdf) => k.same_regency)).length)} kombinasi memiliki kandidat dalam Kabupaten/Kota yang sama.</p>
                          {hasilScanGap.map(({ group, check, pemetaan_tersimpan }) => {
                            const kandidatAman = (check.candidates ?? []).filter((k: KandidatScdf) => k.same_regency).slice(0, 3) as KandidatScdf[];
                            const pemetaan = pemetaan_tersimpan || koreksiGapTersimpan[kunciGrupGap(group)]
                              || (group.manual_correction && group.target_saat_ini ? {
                                sesudah: `${group.target_saat_ini.kabupaten} · ${group.target_saat_ini.kecamatan} · ${group.target_saat_ini.desa}`,
                                ticket_lines: group.ticket_lines, dry_kg: group.dry_kg,
                              } : null);
                            return <div key={JSON.stringify(group.source_key)} className="rounded-sm border border-[#D1D5DB] bg-white p-2 text-[10px]">
                              <p><b>Sebelum:</b> {group.source_kabupaten} · {group.source_kecamatan} · {group.source_desa} <span className="text-[#667085]">({fmtFieldBerat(group.dry_kg, "dry_kg")} kg; {fmtJumlah(group.ticket_lines)} baris)</span></p>
                              {kandidatAman.length ? kandidatAman.map((k: KandidatScdf) => <div key={k.ref_id} className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded bg-[#F8F9FC] px-2 py-1">
                                <span><b>Sesudah:</b> {k.kabupaten} · {k.kecamatan} · {k.desa} <span className="text-[#667085]">· Skor kemiripan {fmtPersen(k.score_pct)}%</span></span>
                                {pemetaan ? <span className="rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-2 py-1 font-semibold text-[#027A48]">
                                  ✓ Pemetaan tersimpan{pemetaan.sesudah ? ` · ${pemetaan.sesudah}` : ""}
                                </span> : <button type="button" className="rounded-sm border border-[#175CD3] px-2 py-1 font-semibold text-[#175CD3] disabled:opacity-50" disabled={simpanKoreksiGap.isPending}
                                  onClick={() => setujuiSaranGap(group, k)}>{simpanKoreksiGap.isPending ? "Menyimpan…" : "Setujui & terapkan"}</button>}
                              </div>) : <p className="mt-1 text-[#667085]">{check.status === "cocok" ? "Ejaan sudah cocok pada referensi SCDF; periksa hierarki atau kelengkapan tiket." : "Tidak ditemukan kandidat aman dalam Kabupaten/Kota yang sama. Periksa manual melalui tombol Perbaiki."}</p>}
                            </div>;
                          })}
                        </div>}
                      </section>}
                      <div className="max-h-[58vh] overflow-auto rounded-sm border border-[#E4E5E8]">
                        <table data-uji="tabel-kelompok-gap" className="w-full min-w-[1050px] text-xs">
                          <thead className="sticky top-0 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]">
                            <tr><th className="py-2 pl-3">Kombinasi lokasi sumber</th><th className="px-2">Alasan</th><th className="px-2 text-right">Dry (kg)</th><th className="px-2 text-right">Ticket lines</th><th className="px-2 text-right">Ticket No</th><th className="px-2">Koreksi saat ini</th><th className="px-2 pr-3">Aksi</th></tr>
                          </thead>
                          <tbody>
                            {kelompok.map((group) => {
                              const kunci = JSON.stringify(group.source_key);
                              const sedangDiperbaiki = koreksiGap && JSON.stringify(koreksiGap.source_key) === kunci;
                              return <Fragment key={kunci}>
                                <tr className="border-t border-[#EDEFF2] align-top">
                                  <td className="py-2 pl-3">
                                    <b className="text-[#1D2434]">{group.source_kabupaten || "—"}</b>
                                    <span className="block text-[10px] text-[#64676C]">{group.source_kecamatan || "—"} · {group.source_desa || "—"}</span>
                                    <span className="block font-mono text-[9px] text-[#9AA0A6]">{group.source_key.kabupaten_norm || "—"} / {group.source_key.kecamatan_norm || "—"} / {group.source_key.desa_norm || "—"}</span>
                                  </td>
                                  <td className="px-2 text-[10px] text-[#B54708]">{group.alasan}</td>
                                  <td className="px-2 text-right font-mono">{fmtFieldBerat(group.dry_kg, "dry_kg")}</td>
                                  <td className="px-2 text-right font-mono">{fmtJumlah(group.ticket_lines)}</td>
                                  <td className="px-2 text-right font-mono">{fmtJumlah(group.tickets)}</td>
                                  <td className="px-2 text-[10px]">{group.manual_correction ? `${group.target_saat_ini?.kecamatan || "—"} · ${group.target_saat_ini?.desa || "—"}` : "Belum ada"}</td>
                                  <td className="px-2 pr-3"><button type="button" className="rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-[10px] font-semibold text-[#344054] hover:bg-[#F2F4F7]" onClick={() => sedangDiperbaiki ? tutupKoreksiGap() : mulaiKoreksiGap(group)}>{sedangDiperbaiki ? "Tutup" : "Perbaiki"}</button></td>
                                </tr>
                                {sedangDiperbaiki && <tr className="border-t border-[#EDEFF2] bg-[#FCFCFD]"><td colSpan={7} className="p-3">
                                  <div data-uji="rincian-tiket-gap" className="space-y-2">
                                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#374151]">Baris tiket penyebab gap</p>
                                    <div className="max-h-[230px] overflow-auto rounded-sm border border-[#E4E5E8] bg-white">
                                      <table data-uji="tabel-tiket-gap" className="w-full min-w-[1050px] text-[11px]">
                                        <thead className="sticky top-0 bg-[#F8F8F8] text-left text-[9px] uppercase tracking-wide text-[#64676C]">
                                          <tr><th className="py-1.5 pl-2">Ticket No</th><th className="px-2">Tanggal</th><th className="px-2">Vendor</th><th className="px-2">Item</th><th className="px-2">Asal Getah</th><th className="px-2">Kab / Kec / Desa</th><th className="px-2 text-right">Dry (kg)</th><th className="px-2 pr-2">Alasan</th></tr>
                                        </thead>
                                        <tbody>
                                          {(group.tiket ?? []).map((t: any) => <tr key={t.baris_id} className="border-t border-[#EDEFF2]">
                                            <td className="py-1.5 pl-2 font-mono">{t.ticket_no}<span className="ml-1 text-[9px] text-[#9AA0A6]">· {t.line_seq}</span></td>
                                            <td className="px-2 font-mono">{t.ticket_date || "—"}</td>
                                            <td className="px-2">{t.supplier_code}<span className="block text-[9px] text-[#9AA0A6]">{t.supplier}</span></td>
                                            <td className="px-2 font-mono">{t.item_code}</td>
                                            <td className="px-2">{t.asal_getah}</td>
                                            <td className="px-2"><span className="block">{t.kabupaten}</span><span className="block text-[9px] text-[#64676C]">{t.kecamatan} · {t.desa}</span></td>
                                            <td className="px-2 text-right font-mono">{fmtFieldBerat(t.dry_kg, "dry_kg")}</td>
                                            <td className="px-2 pr-2 text-[10px] text-[#B54708]">{t.reason}</td>
                                          </tr>)}
                                          {!(group.tiket ?? []).length && <tr><td colSpan={8} className="py-4 text-center text-[#9AA0A6]">Tidak ada baris tiket untuk ditampilkan.</td></tr>}
                                        </tbody>
                                      </table>
                                    </div>
                                    {group.tiket_terpotong && <p className="text-[10px] text-[#B54708]">Menampilkan {fmtJumlah(detail.batas_tiket ?? 200)} baris tiket terbaru per kombinasi; total baris tetap {fmtJumlah(group.ticket_lines)}.</p>}
                                    <div data-uji="form-koreksi-gap" className="rounded-sm border border-[#E4E5E8] bg-white p-3">
                                      <p className="text-[10px] font-semibold text-[#344054]">Koreksi SCDF untuk kombinasi sumber ini</p>
                                      <p className="mt-0.5 text-[10px] text-[#64676C]">Kabupaten/Kota sumber: <b className="font-mono">{gapKabupaten || "—"}</b>. Pilih ejaan resmi District dan Sub-district SCDF pada induk yang sama; tidak ada tebakan otomatis.</p>
                                      <div className="mt-2 grid gap-2 md:grid-cols-2">
                                        <label className="block text-[10px] text-[#475467]">District SCDF
                                          <select className="mt-1 w-full rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-xs" value={gapDistrict} onChange={(e) => { setGapDistrict(e.target.value); setGapSubdistrict(""); }} disabled={gapDistrictOptions.isLoading}>
                                            <option value="">{gapDistrictOptions.isLoading ? "Memuat District SCDF…" : "Pilih District SCDF"}</option>
                                            {opsiDistrictGap.map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                            {!districtGapAda && gapDistrict && <option value={gapDistrict}>{gapDistrict} · nilai sumber</option>}
                                          </select>
                                        </label>
                                        <label className="block text-[10px] text-[#475467]">Sub-district SCDF
                                          <select className="mt-1 w-full rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-xs" value={gapSubdistrict} onChange={(e) => setGapSubdistrict(e.target.value)} disabled={!gapDistrict || gapSubdistrictOptions.isLoading}>
                                            <option value="">{!gapDistrict ? "Pilih District terlebih dahulu" : gapSubdistrictOptions.isLoading ? "Memuat Sub-district SCDF…" : "Pilih Sub-district SCDF"}</option>
                                            {opsiSubdistrictGap.map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                            {!subdistrictGapAda && gapSubdistrict && <option value={gapSubdistrict}>{gapSubdistrict} · nilai sumber</option>}
                                          </select>
                                        </label>
                                      </div>
                                      {(gapDistrictOptions.error || gapSubdistrictOptions.error) && <p className="mt-1 text-[10px] text-[#B42318]">Gagal memuat pilihan SCDF: {((gapDistrictOptions.error || gapSubdistrictOptions.error) as Error).message}</p>}
                                      {!gapSubdistrictOptions.isLoading && gapDistrict && !(gapSubdistrictOptions.data?.options?.length) && <p className="mt-1 text-[10px] text-[#B54708]">Tidak ada Sub-district SCDF pada District ini. Periksa parent location pada intake.</p>}
                                      <div className="mt-2 flex flex-wrap gap-1">
                                        <button type="button" className="rounded-sm bg-[#1D2434] px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50" disabled={!gapDistrict || !gapSubdistrict || simpanKoreksiGap.isPending} onClick={() => simpanKoreksiGap.mutate({ kelompok: group, target: gapSubdistrict, district: gapDistrict, row: gapTerpilih! })}>{simpanKoreksiGap.isPending ? "Menyimpan…" : "Simpan koreksi"}</button>
                                        {group.manual_correction && <button type="button" className="rounded-sm border border-[#D1D5DB] px-2 py-1 text-[10px] text-[#B54708] disabled:opacity-50" disabled={simpanKoreksiGap.isPending} onClick={() => { if (window.confirm("Hapus pemetaan SCDF untuk kombinasi lokasi sumber ini? Data intake tetap tersimpan.")) simpanKoreksiGap.mutate({ kelompok: group, target: null, district: gapDistrict, row: gapTerpilih! }); }}>Hapus pemetaan</button>}
                                        <button type="button" className="rounded-sm px-2 py-1 text-[10px] text-[#64676C] hover:bg-[#F8F8F8]" onClick={tutupKoreksiGap}>Batal</button>
                                      </div>
                                      <p className="mt-1 text-[9px] leading-relaxed text-[#9AA0A6]">Sekali Simpan, koreksi berlaku untuk semua tiket dengan kombinasi lokasi sumber ini dan tercatat di audit. Data tiket asli serta referensi SCDF tetap tidak diubah. Untuk mengubah isi tiket, gunakan Data Intake Details.</p>
                                    </div>
                                  </div>
                                </td></tr>}
                              </Fragment>;
                            })}
                            {!kelompok.length && <tr><td colSpan={7} className="py-8 text-center text-[#9AA0A6]">Tidak ada kombinasi sumber yang belum traceable pada node ini. Bila koreksi baru saja disimpan, kembali ke daftar wilayah untuk melihat KPI terbaru.</td></tr>}
                          </tbody>
                        </table>
                      </div>
                      {simpanKoreksiGap.error && <p className="rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(simpanKoreksiGap.error as Error).message}</p>}
                      {simpanKoreksiGap.isSuccess && <p className="rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-3 py-2 text-xs text-[#027A48]">Koreksi SCDF tersimpan. KPI dan rincian gap sedang dimuat ulang.</p>}
                      <p className="text-[10px] leading-relaxed text-[#64676C]">{detail.catatan}</p>
                    </>;
                  })()}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      {selectedActor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/55 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedActor(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="actor-detail-title" className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-sm border border-[#E4E5E8] bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#E4E5E8] px-5 py-4">
              <div><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9AA0A6]">Supplier actor details</p><h3 id="actor-detail-title" className="mt-1 text-lg font-bold text-[#1D2434]">{actorDetail.data?.supplier || selectedActor}</h3><p className="mt-0.5 font-mono text-xs text-[#64676C]">{selectedActor}</p></div>
              <button aria-label="Tutup detail supplier" onClick={() => setSelectedActor(null)} className="rounded-sm border border-[#E4E5E8] px-2.5 py-1 text-lg leading-none text-[#64676C] hover:bg-[#F8F8F8]">×</button>
            </div>
            <div className="overflow-auto p-5">
              {actorDetail.isLoading && <p className="py-10 text-center text-sm text-[#64676C]">Memuat detail supplier…</p>}
              {actorDetail.error && <p className="rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(actorDetail.error as Error).message}</p>}
              {actorDetail.data && (() => {
                const detail = actorDetail.data;
                const origins = detail.origins ?? [];
                return <div className="space-y-5">
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <Kpi title="Filtered Dry turnover" value={detail.period_turnover_mt} unit="MT" />
                    <Kpi title="Intake tickets" value={detail.tickets} unit="tickets" />
                    <Kpi title="Supplier class" value={detail.supplier_class || null} unit=""
                      note={detail.supplier_class ? "Kelas tertinggi pada periode ini · basis Dry (MT) per bulan" : "Belum ada intake pada periode ini"} />
                    <Kpi title="Top sourcing regency" value={null} unit="" note={detail.top_geography?.regency || "Tidak tersedia"} />
                  </div>
                  <div>
                    <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#374151]">Supplier details</h4>
                    <div className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-sm border border-[#E4E5E8] p-4 text-xs sm:grid-cols-4">
                      <div><p className="text-[#9AA0A6]">Alt ID</p><p className="mt-1 font-medium text-[#1D2434]">{detail.alt_id || "Not recorded"}</p></div>
                      <div><p className="text-[#9AA0A6]">Product / category</p><p className="mt-1 font-medium text-[#1D2434]">{detail.product || "Not recorded"}</p></div>
                      <div><p className="text-[#9AA0A6]">Tier</p><p className="mt-1 font-mono text-[#1D2434]">{detail.tier || "Not recorded"}</p></div>
                      <div><p className="text-[#9AA0A6]">Terminal status</p><p className="mt-1 text-[#64676C]">Not recorded in intake/master</p></div>
                      <div><p className="text-[#9AA0A6]">Coordinates</p><p className="mt-1 text-[#64676C]">{detail.coordinates_note}</p></div>
                      <div><p className="text-[#9AA0A6]">Direct producer flag</p><p className="mt-1 text-[#1D2434]">{detail.is_direct_producer ? "Yes — provisional" : "No (default)"}</p></div>
                      <div><p className="text-[#9AA0A6]">Collector affiliation</p><p className="mt-1 text-[#1D2434]">{detail.is_collector ? "Yes" : "No"}</p></div>
                      <div><p className="text-[#9AA0A6]">Collector (T2)</p><p className="mt-1 font-mono text-[11px] text-[#1D2434]">{detail.collector_code || "Not registered"}</p>{detail.collector_name && <p className="mt-0.5 text-[10px] text-[#64676C]">{detail.collector_name}</p>}</div>
                      <div><p className="text-[#9AA0A6]">Sourcing type</p><p className="mt-1 text-[#1D2434]">{detail.sourcing_type_label || "Belum diisi"}</p></div>
                      <div><p className="text-[#9AA0A6]">Sourcing type source</p><p className="mt-1 text-[#1D2434]">{detail.sourcing_type_source}</p></div>
                      <div><p className="text-[#9AA0A6]">Sell to</p><p className="mt-1 text-[#64676C]">Not recorded in intake</p></div>
                    </div>
                  </div>
                  {detail.supply_chain && (() => {
                    const rantai = detail.supply_chain;
                    const semuaLane: any[] = rantai.lanes ?? [];
                    // Lintasan berkolektor ditaruh di atas agar tidak tenggelam
                    // ketika satu vendor punya ratusan lokasi sumber.
                    const lanes = [...semuaLane].sort((a, b) =>
                      (a.mode === "T2" ? 0 : 1) - (b.mode === "T2" ? 0 : 1)
                      || (b.dry_mt - a.dry_mt));
                    const viaKolektor = semuaLane.filter((l: any) => l.mode === "T2").length;
                    return <div>
                      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold uppercase tracking-wide text-[#374151]">Supply chain lanes · Asal Getah → Collector (T2) → Vendor (T1)</h4>
                          <p className="mt-1 text-[10px] text-[#9AA0A6]">Satu baris Supplier Actors = satu rantai. Kolektor tidak dibuat baris terpisah; simpul pabrik tidak ditampilkan karena tidak tercatat di data.</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#64676C]">
                          <span className="rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] px-1.5 py-0.5 font-mono font-semibold text-[#1D2434]">{detail.tier}</span>
                          <span>{rantai.lane_count} lintasan</span>
                          <span>{viaKolektor} via kolektor · {semuaLane.length - viaKolektor} langsung</span>
                          <span className="font-mono">{fmtFieldBerat(rantai.total_dry_mt, "total_dry_mt")} MT</span>
                          <span className="font-mono">{fmtJumlah(detail.tickets)} tiket unik</span>
                          {rantai.ambiguous_lane_count > 0 && <span className="rounded-sm bg-[#FFFAEB] px-1.5 py-0.5 font-semibold text-[#B54708]">⚠ {rantai.ambiguous_lane_count} perlu ditinjau</span>}
                        </div>
                      </div>
                      <div className="max-h-[260px] overflow-auto rounded-sm border border-[#E4E5E8]">
                        <table className="w-full min-w-[940px] text-xs">
                          <thead className="sticky top-0 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]">
                            <tr>
                              <th className="py-2 pl-3">Asal Getah (desa / kecamatan / kabupaten)</th>
                              <th className="px-2">Collector (T2)</th>
                              <th className="px-2">Vendor (T1)</th>
                              <th className="px-2 text-right">Dry (MT)</th>
                              <th className="px-2 text-right">Tiket</th>
                              <th className="px-2 text-right">Traceable (MT)</th>
                              <th className="px-2 pr-3">SCDF</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lanes.map((lane: any, i: number) => {
                              const o = lane.origin ?? {};
                              return <tr key={`${JSON.stringify(o.source_key)}-${i}`} className="border-t border-[#EDEFF2] hover:bg-[#FAFAFA]">
                                <td className="py-2 pl-3">
                                  <span className="font-medium text-[#1D2434]">{o.sub_district || "Unknown"}</span>
                                  <span className="block text-[10px] text-[#64676C]">{o.district || "—"} · {o.regency || "—"}</span>
                                  {o.manual_correction && <span className="block text-[9px] text-[#9AA0A6]">Input: {o.source_sub_district || "—"}</span>}
                                </td>
                                <td className="px-2">
                                  {lane.collector ? <>
                                    <span className="font-mono text-[#1D2434]">{lane.collector.kode}</span>
                                    <span className="block text-[10px] text-[#64676C]">{lane.collector.nama}</span>
                                    {lane.ambiguous && <span className="mt-0.5 block text-[9px] font-semibold text-[#B54708]">⚠ {lane.collectors.length} kandidat: {lane.collectors.map((c: any) => c.kode).join(", ")}</span>}
                                  </> : <span className="text-[#9AA0A6]">Langsung (T1)</span>}
                                </td>
                                <td className="px-2"><span className="font-mono text-[#64676C]">{detail.supplier_code}</span><span className="block text-[10px] text-[#9AA0A6]">{detail.supplier}</span></td>
                                <td className="px-2 text-right font-mono tabular-nums">{fmtFieldBerat(lane.dry_mt, "dry_mt")}</td>
                                <td className="px-2 text-right font-mono tabular-nums">{fmtJumlah(lane.tickets)}</td>
                                <td className="px-2 text-right font-mono tabular-nums">{fmtFieldBerat(lane.traceable_mt, "traceable_mt")}</td>
                                <td className="px-2 pr-3"><span className={`rounded-sm px-1.5 py-0.5 text-[10px] ${o.matched_to_id_aux ? "bg-[#ECFDF3] text-[#027A48]" : "bg-[#FFFAEB] text-[#B54708]"}`}>{o.manual_correction ? "Manual match" : o.matched_to_id_aux ? "Matched" : "Unmatched"}</span></td>
                              </tr>;
                            })}
                            {!lanes.length && <tr><td colSpan={7} className="py-8 text-center text-[#9AA0A6]">Tidak ada lintasan lokasi untuk filter ini.</td></tr>}
                          </tbody>
                        </table>
                      </div>
                      <div className="mt-2 grid gap-2 text-[10px] leading-relaxed text-[#64676C] md:grid-cols-2">
                        <p className="rounded-sm bg-[#F8F8F8] p-2">{rantai.note}</p>
                        <p className="rounded-sm bg-[#F8F8F8] p-2">{rantai.ticket_note}</p>
                      </div>
                    </div>;
                  })()}
                  <div>
                    <div className="mb-2 flex flex-wrap items-end justify-between gap-2"><div><h4 className="text-xs font-bold uppercase tracking-wide text-[#374151]">Sourcing locations from Asal Getah</h4><p className="mt-1 text-[10px] text-[#9AA0A6]">Dry volume and share are calculated from filtered intake rows. Klik Edit untuk memilih District dan Sub-district SCDF; koreksi tidak menimpa intake asli dan berlaku untuk semua tiket dengan kombinasi lokasi sumber yang sama.</p></div><span className="text-[10px] text-[#64676C]">{origins.length} location groups</span></div>
                    <div className="max-h-[320px] overflow-auto rounded-sm border border-[#E4E5E8]">
                      <table className="w-full min-w-[750px] text-xs">
                        <thead className="sticky top-0 bg-[#F8F8F8] text-left text-[10px] uppercase tracking-wide text-[#64676C]"><tr><th className="py-2 pl-3">Country</th><th className="px-2">Regency / city</th><th className="px-2">District</th><th className="px-2">Sub-district</th><th className="px-2 text-right">Dry (MT)</th><th className="px-2 text-right">Share</th><th className="px-2 text-right">Traceable dry (MT)</th><th className="px-2 pr-3">SCDF match</th></tr></thead>
                        <tbody>{origins.map((origin: any, index: number) => {
                          const originKey = JSON.stringify(origin.source_key);
                          const isEditing = editingOrigin && JSON.stringify(editingOrigin.source_key) === originKey;
                          return <tr key={`${originKey}-${index}`} className="border-t border-[#EDEFF2]">
                            <td className="py-2 pl-3">{origin.country || "Indonesia"}</td>
                            <td className="px-2">{origin.regency || "Unknown"}</td>
                            <td className="px-2"><span>{origin.district || "Unknown"}</span>{origin.manual_correction && <p className="text-[9px] text-[#9AA0A6]">Input: {origin.source_district || "Not recorded"}</p>}</td>
                            <td className="px-2">
                              {isEditing ? <div className="min-w-[250px] space-y-1">
                                <select className="w-full rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-xs" value={targetDistrict} onChange={(e) => { setTargetDistrict(e.target.value); setTargetSubdistrict(""); }} disabled={districtOptions.isLoading}>
                                  <option value="">{districtOptions.isLoading ? "Memuat District SCDF…" : "Pilih District SCDF"}</option>
                                  {(districtOptions.data?.options ?? []).map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                  {!districtAda && scdfDipakai?.kecamatan_norm === targetDistrict && <option value={scdfDipakai.kecamatan_norm}>{scdfDipakai.kecamatan} · SCDF</option>}
                                </select>
                                {districtOptions.error && <p className="text-[10px] text-[#B42318]">Gagal memuat District SCDF: {(districtOptions.error as Error).message}</p>}
                                <select className="w-full rounded-sm border border-[#D1D5DB] bg-white px-2 py-1 text-xs" value={targetSubdistrict} onChange={(e) => setTargetSubdistrict(e.target.value)} disabled={!targetDistrict || subdistrictOptions.isLoading}>
                                  <option value="">{!targetDistrict ? "Pilih District terlebih dahulu" : subdistrictOptions.isLoading ? "Memuat Sub-district SCDF…" : "Pilih Sub-district SCDF"}</option>
                                  {(subdistrictOptions.data?.options ?? []).map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                  {!subdistrictAda && scdfDipakai?.desa_norm === targetSubdistrict && <option value={scdfDipakai.desa_norm}>{scdfDipakai.desa} · SCDF</option>}
                                </select>
                                {targetRegency && editingOrigin && targetRegency !== (editingOrigin.source_key?.kabupaten_norm || "") && <p className="rounded-sm border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[9px] leading-relaxed text-[#92400E]">Induk SCDF: <b>{scdfDipakai?.kabupaten || targetRegency}</b> — berbeda dari Kabupaten/Kota sumber. Pemetaan lintas induk tetap koreksi terkontrol; intake asli tidak diubah. <button type="button" className="font-semibold underline decoration-dotted underline-offset-2" onClick={kembaliKeIndukSumber}>Kembali ke induk sumber</button></p>}
                                <div className="rounded-sm border border-[#D1D5DB] bg-[#F8FAFC] p-2">
                                  <p className="text-[10px] font-semibold text-[#344054]">Rekomendasi dari intake tahun sebelumnya{historicalRecommendations.data?.history_through ? ` (s.d. ${historicalRecommendations.data.history_through})` : ""}</p>
                                  {historicalRecommendations.isLoading && <p className="mt-1 text-[10px] text-[#667085]">Menghitung pola historis…</p>}
                                  {(historicalRecommendations.data?.recommendations ?? []).slice(0, 3).map((recommendation: any) => <div key={recommendation.sub_district_norm} className="mt-1 flex items-center justify-between gap-2 text-[10px]"><span><b>{recommendation.sub_district}</b> · Keyakinan historis {fmtPersen(recommendation.confidence_pct)}% · {recommendation.historical_tickets} tiket / {recommendation.historical_years} tahun</span><button className="shrink-0 rounded-sm border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-semibold text-[#344054] hover:bg-[#F2F4F7]" onClick={() => pakaiRekomendasiHistoris(recommendation)}>Pakai</button></div>)}
                                  {historicalRecommendations.error && <p className="mt-1 text-[10px] text-[#B42318]">Gagal memuat rekomendasi historis: {(historicalRecommendations.error as Error).message}</p>}
                                </div>
                                <div className="rounded-sm border border-[#FDE68A] bg-[#FFFBEB] p-2">
                                  <p className="text-[10px] font-semibold text-[#92400E]">Deteksi potensi salah ketik dari SCDF</p>
                                  {typoScdf.isLoading && <p className="mt-1 text-[10px] text-[#667085]">Membandingkan ejaan dengan referensi SCDF…</p>}
                                  {typoScdf.error && <p className="mt-1 text-[10px] text-[#B42318]">Gagal memuat deteksi SCDF: {(typoScdf.error as Error).message}</p>}
                                  {typoScdf.data?.status === "cocok" && <p className="mt-1 text-[10px] text-[#027A48]">{typoScdf.data.pesan}</p>}
                                  {typoScdf.data?.status === "potensi_salah_ketik" && <>
                                    <p className="mt-1 text-[10px] leading-relaxed text-[#92400E]">Nilai sumber berbeda dari ejaan resmi SCDF; periksa kandidat berikut. District: <b>{typoScdf.data?.source?.kecamatan || origin.source_district || "—"}</b> · Sub-district: <b>{typoScdf.data?.source?.desa || origin.source_sub_district || "—"}</b>.</p>
                                    {(typoScdf.data?.candidates ?? []).slice(0, 3).map((kandidat: KandidatScdf) => <div key={kandidat.ref_id} className="mt-1 flex items-center justify-between gap-2 text-[10px]"><span><b>{kandidat.desa}</b> · {kandidat.kecamatan} · {kandidat.kabupaten} · Skor kemiripan {fmtPersen(kandidat.score_pct)}%{!kandidat.same_regency && " · Induk SCDF berbeda"}<span className="block text-[9px] text-[#667085]">{kandidat.alasan}</span></span><button type="button" className="shrink-0 rounded-sm border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-semibold text-[#344054] hover:bg-[#F2F4F7]" onClick={() => pakaiKandidatScdf(kandidat)}>Pakai</button></div>)}
                                  </>}
                                  {typoScdf.data?.status === "tidak_ada_kandidat" && <p className="mt-1 text-[10px] text-[#667085]">{typoScdf.data.pesan} Periksa ejaan secara manual pada dropdown SCDF.</p>}
                                  {typoScdf.data?.status === "referensi_kosong" && <p className="mt-1 text-[10px] text-[#B54708]">{typoScdf.data.pesan}</p>}
                                  {typoScdf.data?.status === "sumber_tidak_lengkap" && <p className="mt-1 text-[10px] text-[#B54708]">District atau Sub-district sumber belum lengkap untuk dideteksi.</p>}
                                </div>
                                {!subdistrictOptions.isLoading && !(subdistrictOptions.data?.options?.length) && <p className="text-[10px] text-[#B54708]">Tidak ada pilihan SCDF untuk Regency/District ini. Periksa parent location pada intake.</p>}
                                <div className="flex flex-wrap gap-1">
                                  <button className="rounded-sm bg-[#1D2434] px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50" disabled={!targetDistrict || !targetSubdistrict || simpanKoreksi.isPending} onClick={() => simpanKoreksi.mutate({ origin, target: targetSubdistrict })}>{simpanKoreksi.isPending ? "Menyimpan…" : "Simpan"}</button>
                                  {origin.manual_correction && <button className="rounded-sm border border-[#D1D5DB] px-2 py-1 text-[10px] text-[#B54708] disabled:opacity-50" disabled={simpanKoreksi.isPending} onClick={() => hapusPemetaan(origin)}>Hapus pemetaan</button>}
                                  <button className="rounded-sm px-2 py-1 text-[10px] text-[#64676C] hover:bg-[#F8F8F8]" onClick={tutupEditOrigin}>Batal</button>
                                </div>
                                <p className="text-[9px] text-[#9AA0A6]">Koreksi berlaku untuk semua tiket dengan kombinasi lokasi sumber ini.</p>
                              </div> : <div className="flex items-start justify-between gap-2">
                                <div><span>{origin.sub_district || "Unknown"}</span>{origin.manual_correction && <p className="text-[9px] text-[#9AA0A6]">Input: {origin.source_sub_district}</p>}</div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                  <button className="text-[10px] font-semibold text-[#475467] underline decoration-dotted underline-offset-2 hover:text-[#B91C1C]" onClick={() => mulaiEditOrigin(origin)}>Edit</button>
                                  {origin.manual_correction && <button className="text-[10px] font-semibold text-[#B42318] underline decoration-dotted underline-offset-2" disabled={simpanKoreksi.isPending} onClick={() => hapusPemetaan(origin)}>Hapus pemetaan</button>}
                                </div>
                              </div>}
                            </td>
                            <td className="px-2 text-right font-mono">{fmtFieldBerat(origin.dry_mt, "dry_mt")}</td>
                            <td className="px-2 text-right font-mono">{fmtPersen(origin.share_pct)}%</td>
                            <td className="px-2 text-right font-mono">{fmtFieldBerat(origin.traceable_mt, "traceable_mt")}</td>
                            <td className="px-2 pr-3"><span className={`rounded-sm px-1.5 py-0.5 text-[10px] ${origin.matched_to_id_aux ? "bg-[#ECFDF3] text-[#027A48]" : "bg-[#FFFAEB] text-[#B54708]"}`}>{origin.manual_correction ? "Manual match" : origin.matched_to_id_aux ? "Matched" : "Unmatched"}</span></td>
                          </tr>;
                        })}
                          {!origins.length && <tr><td colSpan={8} className="py-8 text-center text-[#9AA0A6]">Tidak ada rincian lokasi untuk filter ini.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                    {simpanKoreksi.error && <p className="mt-2 rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(simpanKoreksi.error as Error).message}</p>}
                    <div className="mt-2 grid gap-2 text-[10px] leading-relaxed text-[#64676C] md:grid-cols-2"><p className="rounded-sm bg-[#F8F8F8] p-2">{detail.supply_chain_note}</p><p className="rounded-sm bg-[#F8F8F8] p-2">Top geography is the largest recorded origin. Province and administrative codes are not supplied by SCDF and are intentionally omitted; unmatched names are shown as received after normalization.</p></div>
                  </div>
                </div>;
              })()}
            </div>
          </section>
        </div>
      )}
      {q.error && <p className="rounded-sm border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">{(q.error as Error).message}</p>}
      <p className="text-[10px] leading-relaxed text-[#9AA0A6]">* Direct producer adalah flag sementara per supplier dan default-nya Tidak. Code geografi tidak ada di SCDF; kolom Code sengaja dikosongkan, terpisah dari pencocokan nama wilayah.</p>
    </section>
  );
}
