/* ==========================================================================
   Arsip Katalog Netflix — Interactive Dashboard Script
   Pure JavaScript + Chart.js (tanpa fetch/CORS, data dimuat dari data.js)
   ========================================================================== */

(() => {
  "use strict";

  // ------------------------------------------------------------------------
  // 1. Bootstrap & Guard
  // ------------------------------------------------------------------------
  const DATA = window.NETFLIX_DATA;
  if (!DATA || !Array.isArray(DATA.records)) {
    console.error("window.NETFLIX_DATA tidak ditemukan. Pastikan data.js dimuat sebelum script.js.");
    const tbody = document.getElementById("catalog-tbody");
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Gagal memuat data.js. Pastikan file berada di folder root yang sama.</td></tr>';
    }
    return;
  }

  if (typeof window.Chart === "undefined") {
    console.error("Library Chart.js gagal dimuat.");
    return;
  }

  const { meta, dictionaries, records } = DATA;
  const { countries, genres, ratings, rating_group_map: RATING_GROUP_MAP, rating_group_order: RATING_GROUP_ORDER } = dictionaries;

  // Format angka Indonesia (titik ribuan, koma desimal)
  const fmtInt = new Intl.NumberFormat("id-ID");
  const fmtPct = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtDec = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  // Palet warna konsisten dengan style.css
  const COLORS = {
    accent: "#e50914",
    accentDim: "rgba(229, 9, 20, 0.32)",
    tv: "#c4c4cc",
    barDefault: "#48484f",
    barDim: "#2e2e33",
    barHover: "#75757f",
    pieType: ["#e50914", "#c4c4cc"],
    pieGroups: ["#e50914", "#c8c8d0", "#8b8b94", "#5e5e67", "#3f3f46"],
    grid: "rgba(237, 237, 237, 0.07)",
    tick: "#8e8e95",
    cardBg: "#19191b",
    tooltipBg: "#232325",
    tooltipBorder: "rgba(237, 237, 237, 0.14)",
    textPrimary: "#ededed",
    textSecondary: "#b0b0b6",
  };

  // Global Chart.js defaults
  Chart.defaults.font.family = '"IBM Plex Sans", system-ui, -apple-system, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = COLORS.tick;
  Chart.defaults.animation.duration = 320;
  Chart.defaults.animation.easing = "easeOutQuart";

  // Plugin ringan untuk label angka di ujung batang horizontal (Bar Chart)
  const barValueLabelsPlugin = {
    id: "barValueLabels",
    afterDatasetsDraw(chart) {
      if (chart.config.type !== "bar") return;
      const { ctx, chartArea } = chart;
      const meta0 = chart.getDatasetMeta(0);
      if (!meta0 || !meta0.data) return;
      const values = chart.data.datasets[0].data;

      ctx.save();
      ctx.font = '500 11px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillStyle = COLORS.textSecondary;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";

      meta0.data.forEach((bar, i) => {
        const val = values[i];
        if (val === undefined || val === null) return;
        const text = fmtInt.format(val);
        const xPos = bar.x + 8;
        if (xPos + ctx.measureText(text).width <= chart.width - 4) {
          ctx.fillText(text, xPos, bar.y);
        } else {
          ctx.textAlign = "right";
          ctx.fillStyle = COLORS.textPrimary;
          ctx.fillText(text, Math.min(bar.x - 6, chartArea.right - 6), bar.y);
          ctx.textAlign = "left";
          ctx.fillStyle = COLORS.textSecondary;
        }
      });
      ctx.restore();
    },
  };

  // Pre-decode indeks record untuk performa filter cepat (8.796 baris)
  // Tuple: [title, typeIdx(0=Movie,1=TV), pcIdx(-1=null), countryIds[], genreIds[], ratingIdx(-1=null), releaseYear, yearAdded, duration]
  const decoded = records.map((r) => {
    const type = r[1] === 0 ? "Movie" : "TV Show";
    const rating = r[5] >= 0 ? ratings[r[5]] : null;
    const ratingGroup = rating ? (RATING_GROUP_MAP[rating] || "Lainnya") : null;
    const durationText = r[8] || null;
    let durationNum = null;
    if (durationText) {
      const m = /^(\d+)/.exec(durationText);
      if (m) durationNum = Number(m[1]);
    }
    const primaryCountry = r[2] >= 0 ? countries[r[2]] : null;
    const countryNames = r[3].map((id) => countries[id]);
    const countrySearch = countryNames.join(" ").toLowerCase();

    return {
      title: r[0],
      titleLower: r[0].toLowerCase(),
      type,
      primaryCountry,
      countryIds: r[3],
      countryNames,
      countrySearch,
      genreIds: r[4],
      rating,
      ratingGroup,
      releaseYear: r[6],
      yearAdded: r[7],
      durationText,
      durationNum,
    };
  });

  // ------------------------------------------------------------------------
  // 2. State
  // ------------------------------------------------------------------------
  const state = {
    globalType: "all",       // "all" | "Movie" | "TV Show"
    yearRange: "all",        // "all" | "2019-2021" | "2016-2020" | "2015-2021" | "2008-2015"
    trendMode: "year_added", // "year_added" | "release_year"
    releaseWindow: "focus",  // "focus" (2010–2021) | "all"
    barMode: "country",      // "country" | "genre" | "rating"
    pieMode: "type",         // "type" | "rating_group"
    pieAutoSwitched: false,

    // Active click selection (cross-filter ke banner + tabel katalog)
    // { kind: "country" | "genre" | "rating" | "type" | "rating_group", value: string } | null
    selection: null,

    // Catalog controls
    search: "",
    catalogRating: "all",
    sort: "added_desc",
    page: 1,
    pageSize: 12,
  };

  let trendChart = null;
  let barChart = null;
  let pieChart = null;

  // Simpan urutan label/nilai terbaru agar click handler akurat
  let currentBarItems = [];
  let currentPieItems = [];

  // ------------------------------------------------------------------------
  // 3. DOM References
  // ------------------------------------------------------------------------
  const els = {
    heroTotal: document.getElementById("hero-total-count"),
    note2021Count: document.getElementById("note-2021-count"),
    yearRangeSelect: document.getElementById("year-range-select"),
    resetGlobalBtn: document.getElementById("reset-global-btn"),

    kpiTotal: document.getElementById("kpi-total"),
    kpiTotalMeta: document.getElementById("kpi-total-meta"),
    kpiMovie: document.getElementById("kpi-movie"),
    kpiMovieMeta: document.getElementById("kpi-movie-meta"),
    kpiTv: document.getElementById("kpi-tv"),
    kpiTvMeta: document.getElementById("kpi-tv-meta"),
    kpiCountry: document.getElementById("kpi-country"),
    kpiCountryMeta: document.getElementById("kpi-country-meta"),

    selectionBanner: document.getElementById("selection-banner"),
    selectionTitle: document.getElementById("selection-title"),
    selectionDetail: document.getElementById("selection-detail"),
    clearSelectionBtn: document.getElementById("clear-selection-btn"),

    trendTitle: document.getElementById("trend-title"),
    trendSubtitle: document.getElementById("trend-subtitle"),
    trendNote: document.getElementById("trend-note"),
    releaseWindowToggle: document.getElementById("release-window-toggle"),
    statMovieDur: document.getElementById("stat-movie-duration"),
    statTvDur: document.getElementById("stat-tv-duration"),

    barTitle: document.getElementById("bar-title"),
    barSubtitle: document.getElementById("bar-subtitle"),
    barNote: document.getElementById("bar-note"),

    pieTitle: document.getElementById("pie-title"),
    pieSubtitle: document.getElementById("pie-subtitle"),
    pieLegend: document.getElementById("pie-legend"),
    pieNote: document.getElementById("pie-note"),
    pieBtnType: document.getElementById("pie-btn-type"),
    pieBtnRating: document.getElementById("pie-btn-rating"),

    catalogCountText: document.getElementById("catalog-count-text"),
    catalogSearch: document.getElementById("catalog-search"),
    catalogRatingFilter: document.getElementById("catalog-rating-filter"),
    catalogSort: document.getElementById("catalog-sort"),
    catalogTbody: document.getElementById("catalog-tbody"),
    paginationInfo: document.getElementById("pagination-info"),
    pagePrev: document.getElementById("page-prev"),
    pageNext: document.getElementById("page-next"),

    footerCleaning: document.getElementById("footer-cleaning-summary"),
  };

  // ------------------------------------------------------------------------
  // 4. Helpers
  // ------------------------------------------------------------------------
  function parseYearRange(key) {
    if (key === "all") return null;
    const [start, end] = key.split("-").map(Number);
    return { start, end };
  }

  function getGlobalFiltered() {
    const range = parseYearRange(state.yearRange);
    return decoded.filter((row) => {
      if (state.globalType !== "all" && row.type !== state.globalType) {
        return false;
      }
      if (range) {
        if (row.yearAdded === null || row.yearAdded < range.start || row.yearAdded > range.end) {
          return false;
        }
      }
      return true;
    });
  }

  function matchesSelection(row, sel) {
    if (!sel) return true;
    if (sel.kind === "country") {
      return row.countryIds.includes(sel.id);
    }
    if (sel.kind === "genre") {
      return row.genreIds.includes(sel.id);
    }
    if (sel.kind === "rating") {
      return row.rating === sel.value;
    }
    if (sel.kind === "type") {
      return row.type === sel.value;
    }
    if (sel.kind === "rating_group") {
      return row.ratingGroup === sel.value;
    }
    return true;
  }

  function formatSelectionKind(kind) {
    const map = {
      country: "Negara produsen",
      genre: "Genre",
      rating: "Rating",
      type: "Tipe tayangan",
      rating_group: "Kelompok rating usia",
    };
    return map[kind] || kind;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function setActiveSegment(selector, attrName, value) {
    document.querySelectorAll(selector).forEach((btn) => {
      const isActive = btn.getAttribute(attrName) === value;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
  }

  function baseTooltipStyle() {
    return {
      backgroundColor: COLORS.tooltipBg,
      borderColor: COLORS.tooltipBorder,
      borderWidth: 1,
      titleColor: COLORS.textPrimary,
      bodyColor: COLORS.textSecondary,
      titleFont: { size: 13, weight: "500" },
      bodyFont: { size: 12, weight: "400" },
      padding: 12,
      cornerRadius: 8,
      displayColors: true,
      boxWidth: 8,
      boxHeight: 8,
      boxPadding: 6,
    };
  }

  function computeDurationSummary(rows) {
    const movieMins = [];
    const tvSeasons = [];
    for (const r of rows) {
      if (r.durationNum === null) continue;
      if (r.type === "Movie") movieMins.push(r.durationNum);
      else tvSeasons.push(r.durationNum);
    }

    if (movieMins.length > 0) {
      const avg = movieMins.reduce((a, b) => a + b, 0) / movieMins.length;
      const sorted = movieMins.slice().sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      els.statMovieDur.textContent = `Rata-rata ${fmtDec.format(avg)} mnt · Median ${fmtInt.format(median)} mnt`;
    } else {
      els.statMovieDur.textContent = "Tidak ada Movie dalam filter";
    }

    if (tvSeasons.length > 0) {
      const oneSeason = tvSeasons.filter((s) => s === 1).length;
      const maxSeason = Math.max(...tvSeasons);
      const share = (oneSeason / tvSeasons.length) * 100;
      els.statTvDur.textContent = `${fmtPct.format(share)}% 1 musim · Maks ${fmtInt.format(maxSeason)} musim`;
    } else {
      els.statTvDur.textContent = "Tidak ada TV Show dalam filter";
    }
  }

  // ------------------------------------------------------------------------
  // 5. Render Functions
  // ------------------------------------------------------------------------
  function renderKPIs(rows) {
    const total = rows.length;
    let movieCount = 0;
    let tvCount = 0;
    const countryCounts = new Map();
    const yearCounts = new Map();

    for (const r of rows) {
      if (r.type === "Movie") movieCount += 1;
      else tvCount += 1;

      for (const cid of r.countryIds) {
        countryCounts.set(cid, (countryCounts.get(cid) || 0) + 1);
      }
      if (r.yearAdded !== null) {
        yearCounts.set(r.yearAdded, (yearCounts.get(r.yearAdded) || 0) + 1);
      }
    }

    // Tahun puncak berdasarkan date_added pada data terfilter
    let peakYear = null;
    let peakCount = 0;
    for (const [yr, cnt] of yearCounts.entries()) {
      if (cnt > peakCount) {
        peakCount = cnt;
        peakYear = yr;
      }
    }

    // Negara teratas (split per item)
    let topCountryId = null;
    let topCountryCount = 0;
    for (const [cid, cnt] of countryCounts.entries()) {
      if (cnt > topCountryCount) {
        topCountryCount = cnt;
        topCountryId = cid;
      }
    }

    els.kpiTotal.textContent = fmtInt.format(total);
    els.kpiTotalMeta.textContent = peakYear
      ? `Tahun puncak masuk: ${peakYear} (${fmtInt.format(peakCount)} judul)`
      : "Tidak ada data pada filter";

    const moviePct = total ? (movieCount / total) * 100 : 0;
    const tvPct = total ? (tvCount / total) * 100 : 0;

    els.kpiMovie.textContent = fmtInt.format(movieCount);
    els.kpiMovieMeta.textContent = total ? `${fmtPct.format(moviePct)}% dari total terfilter` : "0%";

    els.kpiTv.textContent = fmtInt.format(tvCount);
    els.kpiTvMeta.textContent = total ? `${fmtPct.format(tvPct)}% dari total terfilter` : "0%";

    if (topCountryId !== null) {
      const name = countries[topCountryId];
      els.kpiCountry.textContent = name;
      const missingCountry = rows.filter((r) => r.countryIds.length === 0).length;
      els.kpiCountryMeta.textContent = `${fmtInt.format(topCountryCount)} judul (${missingCountry > 0 ? `${fmtInt.format(missingCountry)} tanpa negara` : "lengkap"})`;
    } else {
      els.kpiCountry.textContent = "—";
      els.kpiCountryMeta.textContent = "Tidak ada data negara";
    }

    computeDurationSummary(rows);
  }

  function renderSelectionBanner(globalRows) {
    if (!state.selection) {
      els.selectionBanner.hidden = true;
      return;
    }

    const matched = globalRows.filter((r) => matchesSelection(r, state.selection));
    const count = matched.length;
    const movieCnt = matched.filter((r) => r.type === "Movie").length;
    const tvCnt = count - movieCnt;
    const pct = globalRows.length ? (count / globalRows.length) * 100 : 0;

    els.selectionTitle.textContent = `${formatSelectionKind(state.selection.kind)}: ${state.selection.value}`;
    els.selectionDetail.textContent = `${fmtInt.format(count)} judul (${fmtPct.format(pct)}% dari filter global) · Movie: ${fmtInt.format(movieCnt)} · TV Show: ${fmtInt.format(tvCnt)}`;
    els.selectionBanner.hidden = false;
  }

  function renderTrendChart(rows) {
    const isAdded = state.trendMode === "year_added";
    els.releaseWindowToggle.hidden = isAdded;

    if (isAdded) {
      els.trendTitle.textContent = "Tren penambahan judul per tahun";
      els.trendSubtitle.textContent = "Jumlah Movie dan TV Show berdasarkan tanggal masuk katalog (date_added)";
      els.trendNote.innerHTML = `
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <span>Data <code class="inline-code">date_added</code> tahun 2021 belum penuh satu tahun (hanya mencakup Januari hingga 25 September 2021, sebanyak <span class="tabular">${fmtInt.format(meta.titles_2021_added)}</span> judul).</span>
      `;
    } else {
      const windowLabel = state.releaseWindow === "focus" ? "rentang fokus 2010–2021" : "seluruh tahun rilis (1925–2021)";
      els.trendTitle.textContent = "Tren judul berdasarkan tahun rilis";
      els.trendSubtitle.textContent = `Distribusi tahun rilis asli (${windowLabel}) untuk judul dalam filter aktif`;
      els.trendNote.innerHTML = `
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <span><code class="inline-code">release_year</code> menunjukkan tahun rilis awal karya, berbeda dengan tanggal masuk katalog Netflix.</span>
      `;
    }

    // Agregasi per tahun
    const movieMap = new Map();
    const tvMap = new Map();
    const yearsSet = new Set();

    for (const r of rows) {
      const yr = isAdded ? r.yearAdded : r.releaseYear;
      if (yr === null) continue;
      if (!isAdded && state.releaseWindow === "focus" && (yr < 2010 || yr > 2021)) {
        continue;
      }
      yearsSet.add(yr);
      if (r.type === "Movie") movieMap.set(yr, (movieMap.get(yr) || 0) + 1);
      else tvMap.set(yr, (tvMap.get(yr) || 0) + 1);
    }

    const years = Array.from(yearsSet).sort((a, b) => a - b);
    const labels = years.map((y) => (isAdded && y === 2021 ? "2021*" : String(y)));
    const movieSeries = years.map((y) => movieMap.get(y) || 0);
    const tvSeries = years.map((y) => tvMap.get(y) || 0);

    const datasets = [];
    const partialSegment = isAdded
      ? {
          borderDash(ctx) {
            return labels[ctx.p1DataIndex] === "2021*" ? [5, 4] : undefined;
          },
        }
      : undefined;

    if (state.globalType === "all" || state.globalType === "Movie") {
      datasets.push({
        label: "Movie",
        data: movieSeries,
        borderColor: COLORS.accent,
        backgroundColor: "rgba(229, 9, 20, 0.12)",
        borderWidth: 2,
        pointRadius: years.length > 30 ? 0 : 3,
        pointHoverRadius: 5,
        pointBackgroundColor: COLORS.accent,
        pointBorderColor: COLORS.cardBg,
        pointBorderWidth: 1.5,
        tension: 0.25,
        fill: state.globalType === "Movie",
        segment: partialSegment,
      });
    }
    if (state.globalType === "all" || state.globalType === "TV Show") {
      datasets.push({
        label: "TV Show",
        data: tvSeries,
        borderColor: COLORS.tv,
        backgroundColor: "rgba(196, 196, 204, 0.10)",
        borderWidth: 2,
        pointRadius: years.length > 30 ? 0 : 3,
        pointHoverRadius: 5,
        pointBackgroundColor: COLORS.tv,
        pointBorderColor: COLORS.cardBg,
        pointBorderWidth: 1.5,
        tension: 0.25,
        fill: state.globalType === "TV Show",
        segment: partialSegment,
      });
    }

    const ctx = document.getElementById("trendChart").getContext("2d");
    if (!trendChart) {
      trendChart = new Chart(ctx, {
        type: "line",
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: "index",
            intersect: false,
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              ...baseTooltipStyle(),
              callbacks: {
                title(items) {
                  const lbl = items[0]?.label || "";
                  if (lbl === "2021*") {
                    return "Tahun 2021 (parsial: Jan – 25 Sep)";
                  }
                  return `Tahun ${lbl}`;
                },
                label(item) {
                  return ` ${item.dataset.label}: ${fmtInt.format(item.parsed.y)} judul`;
                },
                footer(items) {
                  if (items.length < 2) return "";
                  const total = items.reduce((acc, it) => acc + it.parsed.y, 0);
                  return `Total: ${fmtInt.format(total)} judul`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              border: { color: COLORS.grid },
              ticks: {
                color: COLORS.tick,
                maxRotation: 0,
                autoSkipPadding: 14,
              },
            },
            y: {
              beginAtZero: true,
              grid: { color: COLORS.grid },
              border: { display: false },
              ticks: {
                color: COLORS.tick,
                precision: 0,
                callback(val) {
                  return fmtInt.format(val);
                },
              },
            },
          },
        },
      });
    } else {
      trendChart.data.labels = labels;
      trendChart.data.datasets = datasets;
      trendChart.update();
    }
  }

  function renderBarChart(rows) {
    const mode = state.barMode;
    const counts = new Map();
    let excludedCount = 0;

    if (mode === "country") {
      els.barTitle.textContent = "Top 10 negara produsen";
      els.barSubtitle.textContent = "Aturan split per negara dipisah koma (ko-produksi dihitung per negara). Klik batang untuk memfilter katalog";
      for (const r of rows) {
        if (r.countryIds.length === 0) {
          excludedCount += 1;
          continue;
        }
        for (const cid of r.countryIds) {
          counts.set(cid, (counts.get(cid) || 0) + 1);
        }
      }
      currentBarItems = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([id, count]) => ({ kind: "country", id, label: countries[id], count }));
      els.barNote.textContent = excludedCount > 0
        ? `Catatan: ${fmtInt.format(excludedCount)} judul tanpa informasi negara dikecualikan dari grafik ini.`
        : "Semua judul dalam filter aktif memiliki informasi negara.";
    } else if (mode === "genre") {
      els.barTitle.textContent = "Top 10 genre katalog";
      els.barSubtitle.textContent = "Aturan split per kategori pada kolom listed_in. Klik batang untuk memfilter katalog";
      for (const r of rows) {
        if (r.genreIds.length === 0) {
          excludedCount += 1;
          continue;
        }
        for (const gid of r.genreIds) {
          counts.set(gid, (counts.get(gid) || 0) + 1);
        }
      }
      currentBarItems = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([id, count]) => ({ kind: "genre", id, label: genres[id], count }));
      els.barNote.textContent = "Satu judul dapat memiliki lebih dari satu genre sehingga jumlah total irisan melebihi jumlah judul unik.";
    } else {
      els.barTitle.textContent = "Distribusi rating";
      els.barSubtitle.textContent = "Jumlah judul berdasarkan klasifikasi rating usia. Klik batang untuk memfilter katalog";
      for (const r of rows) {
        if (!r.rating) {
          excludedCount += 1;
          continue;
        }
        counts.set(r.rating, (counts.get(r.rating) || 0) + 1);
      }
      currentBarItems = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([label, count]) => ({ kind: "rating", id: label, label, count }));
      els.barNote.textContent = excludedCount > 0
        ? `Catatan: ${fmtInt.format(excludedCount)} judul tanpa rating (termasuk 3 judul Louis C.K. setelah perbaikan durasi) dikecualikan.`
        : "Semua judul dalam filter aktif memiliki informasi rating.";
    }

    const labels = currentBarItems.map((it) => it.label);
    const values = currentBarItems.map((it) => it.count);
    const bgColors = currentBarItems.map((it, idx) => {
      if (state.selection && state.selection.kind === it.kind) {
        return state.selection.value === it.label ? COLORS.accent : COLORS.barDim;
      }
      return idx === 0 ? COLORS.accent : COLORS.barDefault;
    });

    const ctx = document.getElementById("barChart").getContext("2d");
    if (!barChart) {
      barChart = new Chart(ctx, {
        type: "bar",
        plugins: [barValueLabelsPlugin],
        data: {
          labels,
          datasets: [
            {
              label: "Jumlah judul",
              data: values,
              backgroundColor: bgColors,
              hoverBackgroundColor: currentBarItems.map((it, idx) => (idx === 0 ? COLORS.accent : COLORS.barHover)),
              borderRadius: 4,
              borderSkipped: false,
              barPercentage: 0.72,
              categoryPercentage: 0.86,
            },
          ],
        },
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          layout: {
            padding: {
              right: 48,
            },
          },
          onHover(event, elements) {
            event.native.target.style.cursor = elements.length > 0 ? "pointer" : "default";
          },
          onClick(_event, elements) {
            if (elements.length === 0) return;
            const item = currentBarItems[elements[0].index];
            if (!item) return;
            toggleSelection({ kind: item.kind, id: item.id, value: item.label });
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              ...baseTooltipStyle(),
              displayColors: false,
              callbacks: {
                title(items) {
                  return items[0]?.label || "";
                },
                label(item) {
                  const totalFiltered = getGlobalFiltered().length || 1;
                  const pct = (item.parsed.x / totalFiltered) * 100;
                  return `${fmtInt.format(item.parsed.x)} judul (${fmtPct.format(pct)}% dari filter)`;
                },
                afterLabel() {
                  return "Klik untuk memfilter katalog";
                },
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              grid: { color: COLORS.grid },
              border: { display: false },
              ticks: {
                color: COLORS.tick,
                precision: 0,
                callback(val) {
                  return fmtInt.format(val);
                },
              },
            },
            y: {
              grid: { display: false },
              border: { display: false },
              ticks: {
                color: COLORS.textSecondary,
                font: { size: 12 },
              },
            },
          },
        },
      });
    } else {
      barChart.data.labels = labels;
      barChart.data.datasets[0].data = values;
      barChart.data.datasets[0].backgroundColor = bgColors;
      barChart.data.datasets[0].hoverBackgroundColor = currentBarItems.map((it, idx) => {
        if (state.selection && state.selection.kind === it.kind && state.selection.value === it.label) {
          return COLORS.accent;
        }
        return idx === 0 && (!state.selection || state.selection.kind !== it.kind) ? COLORS.accent : COLORS.barHover;
      });
      barChart.update();
    }
  }

  function renderPieChart(rows) {
    // Jika filter global memilih Movie saja atau TV Show saja, otomatis alihkan ke Kelompok Rating
    if (state.globalType !== "all") {
      if (state.pieMode === "type") {
        state.pieMode = "rating_group";
      }
      state.pieAutoSwitched = true;
      els.pieBtnType.disabled = true;
      els.pieBtnType.title = "Tidak tersedia saat hanya satu tipe tayangan dipilih";
    } else {
      state.pieAutoSwitched = false;
      els.pieBtnType.disabled = false;
      els.pieBtnType.removeAttribute("title");
    }

    setActiveSegment("[data-pie-mode]", "data-pie-mode", state.pieMode);

    let excludedNullRating = 0;

    if (state.pieMode === "type") {
      const movieCount = rows.filter((r) => r.type === "Movie").length;
      const tvCount = rows.length - movieCount;
      els.pieTitle.textContent = "Proporsi Movie vs TV Show";
      els.pieSubtitle.textContent = "Klik irisan untuk melihat ringkasan dan memfilter katalog";
      currentPieItems = [
        { kind: "type", value: "Movie", label: "Movie", count: movieCount, color: COLORS.pieType[0] },
        { kind: "type", value: "TV Show", label: "TV Show", count: tvCount, color: COLORS.pieType[1] },
      ];
      els.pieNote.textContent = "Diagram pie menampilkan rasio unik setiap judul dalam filter aktif.";
    } else {
      els.pieTitle.textContent = "Kelompok rating usia";
      els.pieSubtitle.textContent = state.pieAutoSwitched
        ? `Otomatis dialihkan untuk ${state.globalType} agar proporsi tetap bermakna`
        : "Dewasa (TV-MA, R, NC-17) · Remaja (TV-14, PG-13) · Keluarga/PG · Anak-Anak · Lainnya";
      const counts = new Map();
      for (const grp of RATING_GROUP_ORDER) counts.set(grp, 0);
      for (const r of rows) {
        if (!r.ratingGroup) {
          excludedNullRating += 1;
          continue;
        }
        counts.set(r.ratingGroup, (counts.get(r.ratingGroup) || 0) + 1);
      }
      currentPieItems = RATING_GROUP_ORDER.map((grp, idx) => ({
        kind: "rating_group",
        value: grp,
        label: grp,
        count: counts.get(grp) || 0,
        color: COLORS.pieGroups[idx] || COLORS.barDefault,
      }));
      els.pieNote.textContent = excludedNullRating > 0
        ? `Catatan: ${fmtInt.format(excludedNullRating)} judul tanpa rating dikecualikan dari proporsi kelompok rating.`
        : "Seluruh judul dalam filter aktif memiliki informasi rating.";
    }

    const totalPie = currentPieItems.reduce((acc, it) => acc + it.count, 0);
    const labels = currentPieItems.map((it) => it.label);
    const values = currentPieItems.map((it) => it.count);
    const bgColors = currentPieItems.map((it) => it.color);
    const offsets = currentPieItems.map((it) =>
      state.selection && state.selection.kind === it.kind && state.selection.value === it.value ? 8 : 0
    );

    const ctx = document.getElementById("pieChart").getContext("2d");
    if (!pieChart) {
      pieChart = new Chart(ctx, {
        type: "pie", // Pie Chart asli (bukan doughnut)
        data: {
          labels,
          datasets: [
            {
              data: values,
              backgroundColor: bgColors,
              borderColor: COLORS.cardBg,
              borderWidth: 2,
              hoverOffset: 6,
              offset: offsets,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: 0,
          onHover(event, elements) {
            event.native.target.style.cursor = elements.length > 0 ? "pointer" : "default";
          },
          onClick(_event, elements) {
            if (elements.length === 0) return;
            const item = currentPieItems[elements[0].index];
            if (!item) return;
            toggleSelection({ kind: item.kind, id: item.value, value: item.value });
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              ...baseTooltipStyle(),
              callbacks: {
                label(item) {
                  const sum = item.dataset.data.reduce((a, b) => a + b, 0) || 1;
                  const pct = (item.parsed / sum) * 100;
                  return ` ${item.label}: ${fmtInt.format(item.parsed)} judul (${fmtPct.format(pct)}%)`;
                },
                afterLabel() {
                  return "Klik untuk memfilter katalog";
                },
              },
            },
          },
        },
      });
    } else {
      pieChart.data.labels = labels;
      pieChart.data.datasets[0].data = values;
      pieChart.data.datasets[0].backgroundColor = bgColors;
      pieChart.data.datasets[0].offset = offsets;
      pieChart.update();
    }

    // Custom tabular legend (juga bisa diklik untuk aksesibilitas keyboard)
    els.pieLegend.innerHTML = currentPieItems
      .map((it) => {
        const pct = totalPie ? (it.count / totalPie) * 100 : 0;
        const isSelected = state.selection && state.selection.kind === it.kind && state.selection.value === it.value;
        const isDimmed = state.selection && state.selection.kind === it.kind && !isSelected;
        const cls = ["pie-legend-btn"];
        if (isSelected) cls.push("is-selected");
        if (isDimmed) cls.push("is-dimmed");
        return `
          <li>
            <button type="button" class="${cls.join(" ")}" data-pie-item-kind="${escapeHtml(it.kind)}" data-pie-item-value="${escapeHtml(it.value)}">
              <span class="pie-legend-left">
                <span class="pie-dot" style="background-color: ${it.color}"></span>
                <span class="pie-name">${escapeHtml(it.label)}</span>
              </span>
              <span class="pie-metrics">${fmtInt.format(it.count)} · ${fmtPct.format(pct)}%</span>
            </button>
          </li>
        `;
      })
      .join("");
  }

  function renderCatalog(globalRows) {
    const query = state.search.trim().toLowerCase();
    const ratingFilter = state.catalogRating;

    let rows = globalRows.filter((r) => {
      if (!matchesSelection(r, state.selection)) return false;
      if (ratingFilter !== "all") {
        if (ratingFilter === "__null__") {
          if (r.rating !== null) return false;
        } else if (r.rating !== ratingFilter) {
          return false;
        }
      }
      if (query) {
        if (!r.titleLower.includes(query) && !r.countrySearch.includes(query)) {
          return false;
        }
      }
      return true;
    });

    // Pengurutan
    const sortKey = state.sort;
    rows = rows.slice().sort((a, b) => {
      if (sortKey === "added_desc") {
        return (b.yearAdded || 0) - (a.yearAdded || 0) || a.title.localeCompare(b.title, "id");
      }
      if (sortKey === "added_asc") {
        return (a.yearAdded || 0) - (b.yearAdded || 0) || a.title.localeCompare(b.title, "id");
      }
      if (sortKey === "release_desc") {
        return (b.releaseYear || 0) - (a.releaseYear || 0) || a.title.localeCompare(b.title, "id");
      }
      if (sortKey === "release_asc") {
        return (a.releaseYear || 0) - (b.releaseYear || 0) || a.title.localeCompare(b.title, "id");
      }
      if (sortKey === "title_desc") {
        return b.title.localeCompare(a.title, "id");
      }
      return a.title.localeCompare(b.title, "id");
    });

    const totalMatches = rows.length;
    const totalPages = Math.max(1, Math.ceil(totalMatches / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * state.pageSize;
    const pageRows = rows.slice(startIdx, startIdx + state.pageSize);

    const activeFilterLabel = state.selection ? ` · filter: ${state.selection.value}` : "";
    els.catalogCountText.textContent = `Menampilkan ${fmtInt.format(totalMatches)} judul${activeFilterLabel}`;
    els.paginationInfo.textContent = totalMatches > 0
      ? `Halaman ${fmtInt.format(state.page)} dari ${fmtInt.format(totalPages)} (${fmtInt.format(startIdx + 1)}–${fmtInt.format(Math.min(startIdx + pageRows.length, totalMatches))})`
      : "0 hasil";

    els.pagePrev.disabled = state.page <= 1;
    els.pageNext.disabled = state.page >= totalPages;

    if (pageRows.length === 0) {
      els.catalogTbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Tidak ada judul yang sesuai dengan pencarian atau filter aktif. Coba ubah kata kunci atau reset filter.</td></tr>';
      return;
    }

    els.catalogTbody.innerHTML = pageRows
      .map((r) => {
        const extraCountries = r.countryNames.length > 1 ? r.countryNames.length - 1 : 0;
        const countryHtml = r.primaryCountry
          ? `${escapeHtml(r.primaryCountry)}${extraCountries > 0 ? `<span class="coprod-hint" title="${escapeHtml(r.countryNames.join(", "))}">+${extraCountries}</span>` : ""}`
          : '<span class="muted-cell">Tidak tercatat</span>';
        const ratingHtml = r.rating
          ? `<span class="rating-mono">${escapeHtml(r.rating)}</span>`
          : '<span class="muted-cell">—</span>';
        const durationHtml = r.durationText
          ? escapeHtml(r.durationText)
          : '<span class="muted-cell">—</span>';

        return `
          <tr>
            <td class="title-cell">${escapeHtml(r.title)}</td>
            <td>
              <span class="type-badge">
                <span class="type-dot ${r.type === "Movie" ? "is-movie" : ""}" aria-hidden="true"></span>
                ${escapeHtml(r.type)}
              </span>
            </td>
            <td data-label="Negara">${countryHtml}</td>
            <td class="col-rating-mobile" data-label="Rating">${ratingHtml}</td>
            <td class="col-num" data-label="Rilis">${r.releaseYear !== null ? r.releaseYear : "—"}</td>
            <td class="col-num" data-label="Masuk">${r.yearAdded !== null ? r.yearAdded : "—"}</td>
            <td class="col-num" data-label="Durasi">${durationHtml}</td>
          </tr>
        `;
      })
      .join("");
  }

  function updateAll() {
    const globalRows = getGlobalFiltered();

    // Tampilkan tombol Reset hanya saat filter global tidak default
    const hasGlobalFilter = state.globalType !== "all" || state.yearRange !== "all";
    els.resetGlobalBtn.hidden = !hasGlobalFilter;

    // Bersihkan selection jika tidak relevan dengan tipe global baru
    if (state.selection && state.selection.kind === "type" && state.globalType !== "all") {
      state.selection = null;
    }

    renderKPIs(globalRows);
    renderSelectionBanner(globalRows);
    renderTrendChart(globalRows);
    renderBarChart(globalRows);
    renderPieChart(globalRows);
    renderCatalog(globalRows);
  }

  function toggleSelection(next) {
    if (state.selection && state.selection.kind === next.kind && state.selection.value === next.value) {
      state.selection = null;
    } else {
      state.selection = next;
    }
    state.page = 1;
    updateAll();
  }

  // ------------------------------------------------------------------------
  // 6. Initialize Static Metadata & Dropdown Options
  // ------------------------------------------------------------------------
  function initStatic() {
    els.heroTotal.textContent = fmtInt.format(meta.total_titles);
    els.note2021Count.textContent = fmtInt.format(meta.titles_2021_added);

    const swappedIds = meta.swapped_rating_duration.map((x) => x.show_id).join(", ");
    els.footerCleaning.textContent =
      `Pembersihan: ${meta.swapped_rating_duration.length} baris durasi tertukar ke kolom rating (${swappedIds}) dikembalikan; ${meta.country_empty_tokens_fixed} baris token negara kosong dirapikan; ${meta.null_counts.country} judul tanpa negara dan ${meta.null_counts.rating_after_fix} judul tanpa rating dipertahankan serta hanya dikecualikan pada grafik yang membutuhkan kolom tersebut.`;

    // Populate filter rating katalog
    const frag = document.createDocumentFragment();
    for (const rat of ratings) {
      const opt = document.createElement("option");
      opt.value = rat;
      opt.textContent = rat;
      frag.appendChild(opt);
    }
    const optEmpty = document.createElement("option");
    optEmpty.value = "__null__";
    optEmpty.textContent = "Tanpa rating";
    frag.appendChild(optEmpty);
    els.catalogRatingFilter.appendChild(frag);
  }

  // ------------------------------------------------------------------------
  // 7. Wire Events
  // ------------------------------------------------------------------------
  function bindEvents() {
    // Global Type
    document.querySelectorAll("[data-global-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextType = btn.getAttribute("data-global-type");
        if (nextType === state.globalType) return;
        state.globalType = nextType;
        state.page = 1;
        setActiveSegment("[data-global-type]", "data-global-type", nextType);
        updateAll();
      });
    });

    // Global Year Range
    els.yearRangeSelect.addEventListener("change", () => {
      state.yearRange = els.yearRangeSelect.value;
      state.page = 1;
      updateAll();
    });

    // Reset Global Filters
    els.resetGlobalBtn.addEventListener("click", () => {
      state.globalType = "all";
      state.yearRange = "all";
      state.selection = null;
      state.page = 1;
      els.yearRangeSelect.value = "all";
      setActiveSegment("[data-global-type]", "data-global-type", "all");
      updateAll();
    });

    // Clear Cross-Filter Selection
    els.clearSelectionBtn.addEventListener("click", () => {
      state.selection = null;
      state.page = 1;
      updateAll();
    });

    // Line Chart Mode
    document.querySelectorAll("[data-trend-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-trend-mode");
        if (mode === state.trendMode) return;
        state.trendMode = mode;
        setActiveSegment("[data-trend-mode]", "data-trend-mode", mode);
        renderTrendChart(getGlobalFiltered());
      });
    });

    // Release Year Window Toggle
    document.querySelectorAll("[data-release-window]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const win = btn.getAttribute("data-release-window");
        if (win === state.releaseWindow) return;
        state.releaseWindow = win;
        setActiveSegment("[data-release-window]", "data-release-window", win);
        renderTrendChart(getGlobalFiltered());
      });
    });

    // Bar Chart Mode
    document.querySelectorAll("[data-bar-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-bar-mode");
        if (mode === state.barMode) return;
        state.barMode = mode;
        setActiveSegment("[data-bar-mode]", "data-bar-mode", mode);
        renderBarChart(getGlobalFiltered());
      });
    });

    // Pie Chart Mode
    document.querySelectorAll("[data-pie-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const mode = btn.getAttribute("data-pie-mode");
        if (mode === state.pieMode) return;
        state.pieMode = mode;
        renderPieChart(getGlobalFiltered());
      });
    });

    // Pie Legend Click Delegation
    els.pieLegend.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pie-item-kind]");
      if (!btn) return;
      const kind = btn.getAttribute("data-pie-item-kind");
      const value = btn.getAttribute("data-pie-item-value");
      toggleSelection({ kind, id: value, value });
    });

    // Catalog Search (debounce ringan)
    let searchTimer = null;
    els.catalogSearch.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = els.catalogSearch.value;
        state.page = 1;
        renderCatalog(getGlobalFiltered());
      }, 120);
    });

    els.catalogRatingFilter.addEventListener("change", () => {
      state.catalogRating = els.catalogRatingFilter.value;
      state.page = 1;
      renderCatalog(getGlobalFiltered());
    });

    els.catalogSort.addEventListener("change", () => {
      state.sort = els.catalogSort.value;
      state.page = 1;
      renderCatalog(getGlobalFiltered());
    });

    els.pagePrev.addEventListener("click", () => {
      if (state.page > 1) {
        state.page -= 1;
        renderCatalog(getGlobalFiltered());
      }
    });

    els.pageNext.addEventListener("click", () => {
      state.page += 1;
      renderCatalog(getGlobalFiltered());
    });

    // Highlight navigasi aktif sesuai scroll
    const sections = ["ringkasan", "tren", "distribusi", "katalog"]
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    const navLinks = Array.from(document.querySelectorAll(".nav-link"));

    if ("IntersectionObserver" in window && sections.length > 0) {
      const setNavActive = (id) => {
        navLinks.forEach((link) => {
          link.classList.toggle("is-active", link.getAttribute("href") === `#${id}`);
        });
      };

      const observer = new IntersectionObserver(
        (entries) => {
          if (window.scrollY < 60) {
            setNavActive("ringkasan");
            return;
          }
          const visible = entries
            .filter((entry) => entry.isIntersecting)
            .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
          if (visible.length > 0) {
            setNavActive(visible[0].target.id);
          }
        },
        { rootMargin: "-20% 0px -60% 0px", threshold: [0.1, 0.4, 0.7] }
      );
      sections.forEach((sec) => observer.observe(sec));

      window.addEventListener(
        "scroll",
        () => {
          if (window.scrollY < 60) setNavActive("ringkasan");
        },
        { passive: true }
      );
    }
  }

  initStatic();
  bindEvents();
  updateAll();
})();
