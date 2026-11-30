import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Kartu, ambilJson, fmtAngka, fmtTanggal, kelasInput, kelasTombolAnalisa,
  kelasTombolKecil, kirimMetode, pesanGalat,
} from "../bersama";
import { useBahasa } from "../i18n";

type Baris = any;
type Pesan = { jenis: "sukses" | "galat"; teks: string } | null;

function Selisih({ baris, satuan }: { baris: Baris; satuan: "kg" | "ton" }) {
  const { t } = useBahasa();
  const desimal = satuan === "kg" ? 1 : 3;
  const asli = baris[`selisih_${satuan}`];
  const efektif = baris[`selisih_efektif_${satuan}`];
  if (!baris.direvisi) {
    return <span className="font-mono font-semibold text-[#B45309]">
      {fmtAngka(asli, desimal)}
    </span>;
  }
  return (
    <span className="font-mono font-semibold text-[#15803D]"
          title={`${t("Selisih asli")} ${fmtAngka(asli, desimal)} ${satuan} · ${t("setelah revisi")} ${fmtAngka(efektif, desimal)} ${satuan}`}>
      {fmtAngka(efektif, desimal)}
      <span className="ml-1 align-middle text-[9px] font-semibold uppercase tracking-wider text-[#15803D]">
        · {t("Direvisi")}
      </span>
    </span>
  );
}

function TandaRevisi({ baris, satuan }: { baris: Baris; satuan: "kg" | "ton" }) {
  const { t } = useBahasa();
  const desimal = satuan === "kg" ? 1 : 3;
  const asli = baris[`selisih_${satuan}`];
  const efektif = baris[`selisih_efektif_${satuan}`];
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-[#A6F4C5] bg-[#ECFDF3] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#027A48]"
          title={`${t("Selisih asli")} ${fmtAngka(asli, desimal)} ${satuan} → ${fmtAngka(efektif, desimal)} ${satuan}`}>
      ✓ {t("Direvisi")} · {t("Histori")}
    </span>
  );
}

function KeteranganKeputusan({ baris, satuan }: {
  baris: Baris; satuan: "kg" | "ton";
}) {
  const { t } = useBahasa();
  const desimal = satuan === "kg" ? 0 : 3;
  const nilai = baris[`nilai_dipakai_${satuan}`];
  if (!baris.direvisi) {
    return <span className="text-xs text-[#64676C]">{baris.status}</span>;
  }
  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <TandaRevisi baris={baris} satuan={satuan} />
        <span className="font-semibold text-[#15803D]">{baris.status}</span>
      </div>
      <p className="mt-0.5 text-[10px] leading-relaxed text-[#64676C]">
        {t("Nilai dipakai")}: <b className="font-mono text-[#1D2434]">
          {fmtAngka(nilai, desimal)} {satuan}
        </b>
        {baris.koreksi?.oleh && <> · {baris.koreksi.oleh}</>}
        {baris.koreksi?.pada && <> · {baris.koreksi.pada}</>}
      </p>
      {baris.koreksi?.alasan && (
        <p className="mt-0.5 text-[10px] text-[#64676C]">
          {t("Alasan")}: {baris.koreksi.alasan}
        </p>
      )}
    </div>
  );
}

function RingkasanRevisi({ baris, jenis, satuan, bisa, sedang, buka, batal }: {
  baris: Baris; jenis: "harian" | "diketahui"; satuan: "kg" | "ton";
  bisa: boolean; sedang: boolean; buka: () => void; batal: (v: any) => void;
}) {
  const { t } = useBahasa();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <TandaRevisi baris={baris} satuan={satuan} />
      {bisa ? (
        <>
          <button type="button" className={kelasTombolKecil}
                  disabled={sedang} onClick={buka}>
            {t("Revisi")}
          </button>
          <button type="button"
                  className="rounded-sm border border-[#FECACA] px-2 py-1 text-[11px] font-semibold text-[#B42318] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={sedang}
                  title={t("Batalkan revisi")}
                  onClick={() => {
                    if (window.confirm(`${t("Batalkan revisi")}? ${t("Selisih asli akan kembali ditampilkan.")}`)) {
                      batal({ jenis, kunci: baris.kunci });
                    }
                  }}>
            {t("Batal")}
          </button>
        </>
      ) : (
        <span className="text-[10px] text-[#64676C]">
          {t("Hanya admin yang dapat menyimpan revisi.")}
        </span>
      )}
    </div>
  );
}

function FormKeputusan({ baris, jenis, satuan, bisa, sedang, epoch, simpan, batal,
  massal = false, draft, simpanDraft, hapusDraft }: {
  baris: Baris;
  jenis: "harian" | "diketahui";
  satuan: "kg" | "ton";
  bisa: boolean;
  sedang: boolean;
  epoch: number;
  simpan: (v: any) => void;
  batal: (v: any) => void;
  massal?: boolean;
  draft?: any;
  simpanDraft?: (v: any) => void;
  hapusDraft?: () => void;
}) {
  const { t } = useBahasa();
  const kunciNilai = `nilai_${satuan}`;
  const desimal = satuan === "kg" ? 0 : 3;
  const [pilih, setPilih] = useState<string>(baris.sumber_dipakai ?? "");
  const [alasan, setAlasan] = useState<string>(baris.koreksi?.alasan ?? "");
  const [modeUbah, setModeUbah] = useState(false);

  useEffect(() => {
    setPilih(draft?.sumber_benar ?? baris.sumber_dipakai ?? "");
    setAlasan(draft?.alasan ?? baris.koreksi?.alasan ?? "");
  }, [baris.kunci, baris.sumber_dipakai, baris.koreksi?.alasan,
      draft?.sumber_benar, draft?.alasan]);
  useEffect(() => {
    setModeUbah(false);
  }, [baris.kunci, baris.koreksi?.pada, baris.direvisi, epoch]);

  if (baris.direvisi && !modeUbah) {
    return <RingkasanRevisi baris={baris} jenis={jenis} satuan={satuan}
                             bisa={bisa} sedang={sedang}
                             buka={() => setModeUbah(true)} batal={batal} />;
  }
  if (!bisa) {
    return <span className="text-[11px] text-[#64676C]">
      {t("Hanya admin yang dapat menyimpan revisi.")}
    </span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        className={`${kelasInput} w-48 disabled:opacity-50`}
        value={draft?.sumber_benar ?? pilih}
        onChange={(e) => {
          const sumber = e.target.value;
          setPilih(sumber);
          if (massal) {
            if (sumber) simpanDraft?.({ jenis, kunci: baris.kunci, sumber_benar: sumber,
              alasan: (draft?.alasan ?? alasan).trim() || null });
            else hapusDraft?.();
          }
        }}
        disabled={sedang}
        aria-label={t("Data mana yang benar?")}
      >
        <option value="">{t("Pilih sumber yang benar")}</option>
        {(baris.pilihan_sumber ?? []).map((o: Baris) => (
          <option key={o.kode} value={o.kode}>
            {`${t(o.label)} · ${fmtAngka(o[kunciNilai], desimal)} ${satuan}`}
          </option>
        ))}
      </select>
      <input
        className={`${kelasInput} w-44 disabled:opacity-50`}
        value={draft?.alasan ?? alasan}
        onChange={(e) => {
          const teks = e.target.value;
          setAlasan(teks);
          const sumber = draft?.sumber_benar ?? pilih;
          if (massal && sumber) simpanDraft?.({ jenis, kunci: baris.kunci,
            sumber_benar: sumber, alasan: teks.trim() || null });
        }}
        placeholder={t("Alasan revisi (opsional)")}
        disabled={sedang}
        maxLength={300}
        aria-label={t("Alasan revisi (opsional)")}
      />
      {massal ? (
        draft && <span className="rounded-sm border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[11px] font-semibold text-[#92400E]">
          {t("Menunggu simpan massal")}
        </span>
      ) : (
        <button
          type="button"
          className={`${kelasTombolAnalisa} disabled:cursor-not-allowed disabled:opacity-50`}
          disabled={!pilih || sedang}
          onClick={() => simpan({
            jenis, kunci: baris.kunci, sumber_benar: pilih,
            alasan: alasan.trim() || null,
          })}
        >
          {sedang ? `⏳ ${t("Memuat…")}` : baris.direvisi
            ? t("Perbarui revisi") : t("Simpan revisi")}
        </button>
      )}
      {baris.direvisi && (
        <>
          <button type="button" className={kelasTombolKecil}
                  disabled={sedang} onClick={() => setModeUbah(false)}>
            {t("Tutup")}
          </button>
          <button type="button"
                  className="rounded-sm border border-[#FECACA] px-2 py-1 text-[11px] font-semibold text-[#B42318] hover:bg-[#FEF2F2] disabled:opacity-50"
                  disabled={sedang}
                  onClick={() => batal({ jenis, kunci: baris.kunci })}>
            {t("Batalkan revisi")}
          </button>
        </>
      )}
    </div>
  );
}

export default function Rekonsiliasi() {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [pesan, setPesan] = useState<Pesan>(null);
  const [epochRevisi, setEpochRevisi] = useState(0);
  const [draftHarian, setDraftHarian] = useState<Record<string, any>>({});
  const q = useQuery({
    queryKey: ["rekonsiliasi"],
    queryFn: () => ambilJson("/api/rekonsiliasi"),
  });

  const segarkan = () => {
    qc.invalidateQueries({ queryKey: ["rekonsiliasi"] });
    qc.invalidateQueries({ queryKey: ["alarm"] });
    qc.invalidateQueries({ queryKey: ["ringkasan-elemen"] });
    qc.invalidateQueries({ queryKey: ["audit"] });
  };
  const simpan = useMutation({
    mutationFn: (v: any) => kirimMetode("/api/rekonsiliasi/keputusan", "POST", v),
    onSuccess: (d: any) => {
      setPesan({ jenis: "sukses", teks: d.pesan });
      setEpochRevisi((n) => n + 1);
      segarkan();
    },
    onError: (e: unknown) => setPesan({ jenis: "galat", teks: pesanGalat(e) }),
  });
  const simpanMassal = useMutation({
    mutationFn: (items: any[]) => kirimMetode(
      "/api/rekonsiliasi/keputusan/bulk", "POST", { items }),
    onSuccess: (d: any) => {
      setDraftHarian({});
      setPesan({ jenis: "sukses", teks: d.pesan });
      setEpochRevisi((n) => n + 1);
      segarkan();
    },
    onError: (e: unknown) => setPesan({ jenis: "galat", teks: pesanGalat(e) }),
  });
  const kunciDraft = (jenis: string, kunci: string) => `${jenis}|${kunci}`;
  const simpanDraft = (v: any) => setDraftHarian((saatIni) => ({
    ...saatIni, [kunciDraft(v.jenis, v.kunci)]: v,
  }));
  const hapusDraft = (jenis: string, kunci: string) => setDraftHarian((saatIni) => {
    const berikutnya = { ...saatIni };
    delete berikutnya[kunciDraft(jenis, kunci)];
    return berikutnya;
  });
  const batal = useMutation({
    mutationFn: (v: any) => kirimMetode(
      `/api/rekonsiliasi/keputusan?jenis=${encodeURIComponent(v.jenis)}` +
      `&kunci=${encodeURIComponent(v.kunci)}`, "DELETE"),
    onSuccess: (d: any) => {
      setPesan({ jenis: "sukses", teks: d.pesan });
      setEpochRevisi((n) => n + 1);
      segarkan();
    },
    onError: (e: unknown) => setPesan({ jenis: "galat", teks: pesanGalat(e) }),
  });

  const bisa = q.data?.bisa_revisi === true;
  const sedang = simpan.isPending || simpanMassal.isPending || batal.isPending;
  const revisiTertunda = Object.values(draftHarian);
  const harian: Baris[] = q.data?.harian ?? [];
  const diketahui: Baris[] = q.data?.diketahui ?? [];
  const takCocok = harian.filter((h) => !h.cocok);
  const sudahDirevisi = harian.filter((h) => h.direvisi);

  return (
    <div className="grid gap-6">
      {pesan && (
        <p className={`rounded-sm border px-3 py-2 text-sm ${
          pesan.jenis === "sukses"
            ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]"
            : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
        }`}>
          {pesan.teks}
        </p>
      )}
      <p className="rounded-sm border border-[#E4E5E8] bg-white px-3 py-2 text-xs text-[#64676C]">
        {t("Data asli tidak diubah; keputusan tercatat dan dapat dibatalkan.")}
        {!bisa && <> {t("Hanya admin yang dapat menyimpan revisi.")}</>}
      </p>

      <Kartu idMetrik="rekonsiliasi" judul={t("Selisih yang sudah diketahui")}
             keterangan={t("Tiket vs Excel lama. Pilih sumber yang benar untuk menutup selisih.")}
             urlEkspor="/api/rekonsiliasi"
             anak={
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="text-left text-[#64676C] border-b">
                  <th className="py-1">{t("Periode")}</th>
                  <th className="text-right">{t("Tiket (ton)")}</th>
                  <th className="text-right">{t("Excel lama (ton)")}</th>
                  <th className="text-right">{t("Selisih (ton)")}</th>
                  <th className="pl-3">{t("Status")}</th>
                  <th className="pl-3">{t("Keputusan")}</th>
                </tr>
              </thead>
              <tbody>
                {diketahui.map((d: Baris) => (
                  <tr key={d.kunci}
                      className={`border-b border-[#EDEFF2] align-top ${d.direvisi ? "border-l-2 border-l-[#15803D] bg-[#FBFFFC]" : ""}`}>
                    <td className="py-1.5 font-medium">{d.periode}</td>
                    <td className="text-right font-mono">{fmtAngka(d.tiket_ton, 3)}</td>
                    <td className="text-right font-mono">{fmtAngka(d.excel_ton, 3)}</td>
                    <td className="text-right"><Selisih baris={d} satuan="ton" /></td>
                    <td className="pl-3"><KeteranganKeputusan baris={d} satuan="ton" /></td>
                    <td className="pl-3 py-1.5">
                      <FormKeputusan baris={d} jenis="diketahui" satuan="ton"
                                     bisa={bisa} sedang={sedang} epoch={epochRevisi}
                                     simpan={(v) => simpan.mutate(v)}
                                     batal={(v) => batal.mutate(v)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(q.data?.catatan ?? []).map((c: string, i: number) => (
            <p key={i} className="mt-2 rounded-sm bg-[#F8F8F8] border border-[#E4E5E8] px-3 py-2 text-xs text-[#1D2434]">
              {c}
            </p>
          ))}
        </>
      } />

      <Kartu idMetrik="rekonsiliasi" judul={t("Pemeriksaan harian: tiket vs pembelian")}
             keterangan={t("Baris berselisih bisa direvisi dengan memilih sumber yang benar.")}
             anak={
        q.isLoading ? (
          <p className="text-sm text-[#64676C]">{t("Memuat…")}</p>
        ) : q.error ? (
          <p className="text-sm text-[#B91C1C]">{pesanGalat(q.error)}</p>
        ) : harian.length === 0 ? (
          <p className="text-sm text-[#64676C]">
            {t("Belum ada data tiket historis untuk dibandingkan — unggah ekspor \"Master Data\" terlebih dahulu.")}
          </p>
        ) : (
          <>
            <p className="mb-2 text-sm text-[#1D2434]">
              {harian.length} {t("tanggal diperiksa")} ·{" "}
              <b className={takCocok.length ? "text-[#B45309]" : "text-[#15803D]"}>
                {takCocok.length} {t("tidak cocok")}
              </b> {t("(toleransi 1 kg)")}
              {sudahDirevisi.length > 0 && <> · <b className="text-[#15803D]">
                {sudahDirevisi.length} {t("direvisi")}
              </b></>}
            </p>
            {bisa && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[#E4E5E8] bg-[#F8F8F8] px-3 py-2">
                <p className="text-xs text-[#64676C]">
                  {revisiTertunda.length
                    ? `${revisiTertunda.length} ${t("revisi disiapkan, belum disimpan")}.`
                    : t("Pilih sumber dan isi alasan pada semua baris terlebih dahulu; revisi akan disimpan sekaligus.")}
                </p>
                <button type="button" className={kelasTombolAnalisa}
                  disabled={!revisiTertunda.length || sedang}
                  onClick={() => {
                    if (window.confirm(`${t("Simpan semua revisi tertunda")}? (${revisiTertunda.length})`)) {
                      simpanMassal.mutate(revisiTertunda);
                    }
                  }}>
                  {simpanMassal.isPending ? `⏳ ${t("Menyimpan…")}`
                    : `${t("Simpan semua revisi")} (${revisiTertunda.length})`}
                </button>
              </div>
            )}
            <div className="max-h-80 overflow-auto">
              <table className="w-full min-w-[1160px] text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-[#64676C] border-b">
                    <th className="py-1">{t("Tanggal")}</th>
                    <th className="text-right">{t("Dry tiket (kg)")}</th>
                    <th className="text-right">{t("Qty pembelian (kg)")}</th>
                    <th className="text-right">{t("Selisih (kg)")}</th>
                    <th className="pl-3">{t("Status")}</th>
                    <th className="pl-3">{t("Keputusan")}</th>
                  </tr>
                </thead>
                <tbody>
                  {harian.map((h: Baris) => (
                    <tr key={h.kunci}
                        className={`border-b border-[#EDEFF2] align-top ${draftHarian[kunciDraft("harian", h.kunci)] ? "bg-[#FFF7ED]" : h.cocok ? "" : "bg-[#FFFBEB]"} ${h.direvisi ? "border-l-2 border-l-[#15803D]" : ""}`}>
                      <td className="py-1">{fmtTanggal(h.tanggal)}</td>
                      <td className="text-right font-mono">{fmtAngka(h.dry_tiket_kg, 0)}</td>
                      <td className="text-right font-mono">{fmtAngka(h.qty_pembelian_kg, 0)}</td>
                      <td className="text-right"><Selisih baris={h} satuan="kg" /></td>
                      <td className="pl-3"><KeteranganKeputusan baris={h} satuan="kg" /></td>
                      <td className="pl-3 py-1">
                        {h.cocok_asli && !h.direvisi ? (
                          <span className="text-[11px] text-[#15803D]">{t("Cocok")}</span>
                        ) : (
                          <FormKeputusan baris={h} jenis="harian" satuan="kg"
                                         bisa={bisa} sedang={sedang} epoch={epochRevisi}
                                         simpan={(v) => simpan.mutate(v)}
                                         batal={(v) => batal.mutate(v)}
                                         massal draft={draftHarian[kunciDraft("harian", h.kunci)]}
                                         simpanDraft={simpanDraft}
                                         hapusDraft={() => hapusDraft("harian", h.kunci)} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      } />
    </div>
  );
}
