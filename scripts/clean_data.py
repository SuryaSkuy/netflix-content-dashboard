"""
Membersihkan dataset netflix_titles.xlsx (sheet 'netflix_titles') dan
menghasilkan file data.js untuk dashboard visualisasi data Netflix.

Jalankan dari folder root proyek:
    python -X utf8 scripts/clean_data.py

Output:
    data.js (UTF-8, siap dimuat langsung lewat <script src="data.js"> tanpa fetch/CORS)
"""

from __future__ import annotations

import datetime
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

ROOT_DIR = Path(__file__).resolve().parent.parent
INPUT_XLSX = ROOT_DIR / "netflix_titles.xlsx"
SHEET_NAME = "netflix_titles"
OUTPUT_JS = ROOT_DIR / "data.js"

# Pemetaan kelompok rating usia (konsisten untuk Pie Chart & filter)
RATING_GROUP_MAP = {
    "TV-MA": "Dewasa",
    "R": "Dewasa",
    "NC-17": "Dewasa",
    "TV-14": "Remaja",
    "PG-13": "Remaja",
    "TV-PG": "Keluarga/PG",
    "PG": "Keluarga/PG",
    "TV-G": "Keluarga/PG",
    "G": "Keluarga/PG",
    "TV-Y": "Anak-Anak",
    "TV-Y7": "Anak-Anak",
    "TV-Y7-FV": "Anak-Anak",
    "NR": "Lainnya",
    "UR": "Lainnya",
}

RATING_GROUP_ORDER = ["Dewasa", "Remaja", "Keluarga/PG", "Anak-Anak", "Lainnya"]

DURATION_PATTERN = re.compile(r"^\d+\s*(min|seasons?)$", re.IGNORECASE)


def normalize_text(value: object) -> str | None:
    """Bersihkan whitespace berlebih & non-breaking space sambil menjaga UTF-8."""
    if value is None:
        return None
    text = str(value)
    # Normalisasi spasi tak-terputus (\xa0) menjadi spasi biasa, lalu rapikan NFC
    text = text.replace("\xa0", " ")
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text if text else None


def parse_date_added(value: object) -> datetime.date | None:
    """Baca date_added baik berupa objek datetime/date Excel maupun teks tanggal."""
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        return value.date()
    if isinstance(value, datetime.date):
        return value

    text = normalize_text(value)
    if not text:
        return None

    for fmt in ("%B %d, %Y", "%b %d, %Y", "%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y"):
        try:
            return datetime.datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Format date_added tidak dikenali: {value!r}")


def split_multi_value(value: object) -> tuple[list[str], bool]:
    """
    Pisahkan nilai multi-item dipisah koma (country / listed_in).
    Aturan konsisten:
      - split berdasarkan koma ','
      - trim spasi & hapus token kosong (akibat koma di awal/akhir)
      - deduplikasi per baris dengan mempertahankan urutan kemunculan
    """
    text = normalize_text(value)
    if not text:
        return [], False
    raw_parts = [normalize_text(p) for p in text.split(",")]
    had_empty_token = any(p is None for p in raw_parts)
    seen: set[str] = set()
    cleaned: list[str] = []
    for part in raw_parts:
        if part and part not in seen:
            seen.add(part)
            cleaned.append(part)
    return cleaned, had_empty_token


def build_data() -> dict:
    if not INPUT_XLSX.exists():
        raise FileNotFoundError(f"File tidak ditemukan: {INPUT_XLSX}")

    wb = openpyxl.load_workbook(INPUT_XLSX, read_only=True, data_only=True)
    if SHEET_NAME not in wb.sheetnames:
        raise ValueError(f"Sheet '{SHEET_NAME}' tidak ditemukan. Tersedia: {wb.sheetnames}")

    ws = wb[SHEET_NAME]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    headers = [normalize_text(h) for h in rows[0]]
    raw_rows = rows[1:]
    idx = {name: pos for pos, name in enumerate(headers)}

    swapped_rows: list[dict] = []
    country_empty_tokens_fixed = 0
    title_whitespace_fixed = 0

    null_counts = {
        "country": 0,
        "rating_raw": 0,
        "rating_after_fix": 0,
        "duration_raw": 0,
        "duration_after_fix": 0,
        "date_added": 0,
        "release_year": 0,
        "listed_in": 0,
    }

    parsed_dates: list[datetime.date] = []
    months_2021: Counter[int] = Counter()
    duplicate_tracker: dict[tuple[str, str, int | None], list[str]] = defaultdict(list)

    country_counter: Counter[str] = Counter()
    genre_counter: Counter[str] = Counter()
    rating_counter: Counter[str] = Counter()
    rating_group_counter: Counter[str] = Counter()
    type_counter: Counter[str] = Counter()

    by_year_added: dict[int, dict[str, int]] = defaultdict(lambda: {"Movie": 0, "TV Show": 0})
    by_release_year: dict[int, dict[str, int]] = defaultdict(lambda: {"Movie": 0, "TV Show": 0})

    movie_minutes: list[int] = []
    tv_seasons: list[int] = []

    raw_records: list[dict] = []

    for excel_row_num, r in enumerate(raw_rows, start=2):
        show_id = normalize_text(r[idx["show_id"]])
        item_type = normalize_text(r[idx["type"]])
        raw_title = r[idx["title"]]
        title = normalize_text(raw_title)

        if not show_id or not item_type or not title:
            continue

        if isinstance(raw_title, str) and raw_title != title:
            title_whitespace_fixed += 1

        # Parse tanggal masuk Netflix
        dt = parse_date_added(r[idx["date_added"]])
        if dt is None:
            null_counts["date_added"] += 1
            year_added = None
        else:
            parsed_dates.append(dt)
            year_added = dt.year
            if dt.year == 2021:
                months_2021[dt.month] += 1

        # Parse release_year
        raw_ry = r[idx["release_year"]]
        release_year = int(raw_ry) if raw_ry is not None and str(raw_ry).strip() != "" else None
        if release_year is None:
            null_counts["release_year"] += 1

        # Rating & duration + perbaikan baris tertukar (mis. Louis C.K.)
        rating = normalize_text(r[idx["rating"]])
        duration = normalize_text(r[idx["duration"]])

        if rating is None:
            null_counts["rating_raw"] += 1
        if duration is None:
            null_counts["duration_raw"] += 1

        if rating and DURATION_PATTERN.match(rating) and duration is None:
            swapped_rows.append(
                {
                    "excel_row": excel_row_num,
                    "show_id": show_id,
                    "title": title,
                    "moved_value": rating,
                }
            )
            duration = rating
            rating = None

        if rating is None:
            null_counts["rating_after_fix"] += 1
        if duration is None:
            null_counts["duration_after_fix"] += 1

        # Pisahkan durasi Movie (menit) dan TV Show (Season) — jangan digabung
        if duration:
            if item_type == "Movie" and duration.lower().endswith("min"):
                m = re.match(r"^(\d+)", duration)
                if m:
                    movie_minutes.append(int(m.group(1)))
            elif item_type == "TV Show" and "season" in duration.lower():
                m = re.match(r"^(\d+)", duration)
                if m:
                    tv_seasons.append(int(m.group(1)))

        # Split multi-nilai country & listed_in secara konsisten
        countries, had_empty_country = split_multi_value(r[idx["country"]])
        if had_empty_country:
            country_empty_tokens_fixed += 1
        if not countries:
            null_counts["country"] += 1

        genres, _ = split_multi_value(r[idx["listed_in"]])
        if not genres:
            null_counts["listed_in"] += 1

        primary_country = countries[0] if countries else None

        # Lacak potensi duplikat judul + tipe + tahun rilis (tidak dihapus diam-diam)
        duplicate_tracker[(title.casefold(), item_type, release_year)].append(show_id)

        # Agregasi penuh dataset
        type_counter[item_type] += 1
        for c in countries:
            country_counter[c] += 1
        for g in genres:
            genre_counter[g] += 1
        if rating:
            rating_counter[rating] += 1
            grp = RATING_GROUP_MAP.get(rating, "Lainnya")
            rating_group_counter[grp] += 1
        if year_added is not None:
            by_year_added[year_added][item_type] += 1
        if release_year is not None:
            by_release_year[release_year][item_type] += 1

        raw_records.append(
            {
                "title": title,
                "type": item_type,
                "primary_country": primary_country,
                "countries": countries,
                "genres": genres,
                "rating": rating,
                "release_year": release_year,
                "year_added": year_added,
                "duration": duration,
            }
        )

    # Susun kamus terurut berdasarkan frekuensi menurun agar ID kecil = populer
    country_list = [name for name, _ in country_counter.most_common()]
    country_to_id = {name: i for i, name in enumerate(country_list)}

    genre_list = [name for name, _ in genre_counter.most_common()]
    genre_to_id = {name: i for i, name in enumerate(genre_list)}

    rating_list = [name for name, _ in rating_counter.most_common()]
    rating_to_id = {name: i for i, name in enumerate(rating_list)}

    # Format ringkas array tuple untuk menjaga ukuran data.js ringan:
    # [title, typeIdx(0=Movie,1=TV Show), primaryCountryId(-1=null), countryIds[], genreIds[], ratingId(-1=null), release_year, year_added, duration]
    compact_rows = []
    for rec in raw_records:
        type_idx = 0 if rec["type"] == "Movie" else 1
        pc_id = country_to_id[rec["primary_country"]] if rec["primary_country"] else -1
        c_ids = [country_to_id[c] for c in rec["countries"]]
        g_ids = [genre_to_id[g] for g in rec["genres"]]
        r_id = rating_to_id[rec["rating"]] if rec["rating"] else -1
        compact_rows.append(
            [
                rec["title"],
                type_idx,
                pc_id,
                c_ids,
                g_ids,
                r_id,
                rec["release_year"],
                rec["year_added"],
                rec["duration"],
            ]
        )

    # Catat potensi duplikat judul identik
    potential_duplicates = [
        {"title": key[0], "type": key[1], "release_year": key[2], "show_ids": sids}
        for key, sids in duplicate_tracker.items()
        if len(sids) > 1
    ]

    min_date = min(parsed_dates).isoformat() if parsed_dates else None
    max_date = max(parsed_dates).isoformat() if parsed_dates else None

    min_release_year = min(by_release_year.keys())
    max_release_year = max(by_release_year.keys())
    min_year_added = min(by_year_added.keys())
    max_year_added = max(by_year_added.keys())

    # Hitung agregat terurut
    agg_year_added = [
        {"year": y, "movie": by_year_added[y]["Movie"], "tv": by_year_added[y]["TV Show"], "total": by_year_added[y]["Movie"] + by_year_added[y]["TV Show"]}
        for y in sorted(by_year_added.keys())
    ]
    agg_release_year = [
        {"year": y, "movie": by_release_year[y]["Movie"], "tv": by_release_year[y]["TV Show"], "total": by_release_year[y]["Movie"] + by_release_year[y]["TV Show"]}
        for y in sorted(by_release_year.keys())
    ]

    movie_minutes_sorted = sorted(movie_minutes)
    mid = len(movie_minutes_sorted) // 2
    movie_median = (
        movie_minutes_sorted[mid]
        if len(movie_minutes_sorted) % 2 == 1
        else (movie_minutes_sorted[mid - 1] + movie_minutes_sorted[mid]) / 2
    )

    peak_added = max(agg_year_added, key=lambda x: x["total"])
    peak_release = max(agg_release_year, key=lambda x: x["total"])

    payload = {
        "meta": {
            "source_file": INPUT_XLSX.name,
            "sheet_name": SHEET_NAME,
            "total_titles": len(compact_rows),
            "movie_count": type_counter["Movie"],
            "tv_show_count": type_counter["TV Show"],
            "date_added_min": min_date,
            "date_added_max": max_date,
            "year_added_min": min_year_added,
            "year_added_max": max_year_added,
            "release_year_min": min_release_year,
            "release_year_max": max_release_year,
            "titles_2021_added": sum(months_2021.values()),
            "months_2021_covered": sorted(months_2021.keys()),
            "unique_countries": len(country_list),
            "unique_genres": len(genre_list),
            "unique_ratings": len(rating_list),
            "swapped_rating_duration": swapped_rows,
            "country_empty_tokens_fixed": country_empty_tokens_fixed,
            "title_whitespace_fixed": title_whitespace_fixed,
            "potential_duplicates": potential_duplicates,
            "null_counts": null_counts,
            "multi_value_rule": "Split per item dipisah koma (,), trim spasi, hapus token kosong, deduplikasi per judul",
            "schema_tuple": [
                "title",
                "type_idx (0=Movie, 1=TV Show)",
                "primary_country_idx (-1=kosong)",
                "country_ids (array indeks ke dictionaries.countries)",
                "genre_ids (array indeks ke dictionaries.genres)",
                "rating_idx (-1=kosong)",
                "release_year",
                "year_added",
                "duration",
            ],
        },
        "dictionaries": {
            "types": ["Movie", "TV Show"],
            "countries": country_list,
            "genres": genre_list,
            "ratings": rating_list,
            "rating_group_map": RATING_GROUP_MAP,
            "rating_group_order": RATING_GROUP_ORDER,
        },
        "aggregates": {
            "by_year_added": agg_year_added,
            "by_release_year": agg_release_year,
            "peak_year_added": peak_added,
            "peak_release_year": peak_release,
            "top_countries": [{"name": k, "count": v} for k, v in country_counter.most_common(10)],
            "top_genres": [{"name": k, "count": v} for k, v in genre_counter.most_common(10)],
            "by_rating": [{"name": k, "count": v} for k, v in rating_counter.most_common()],
            "by_rating_group": [{"name": g, "count": rating_group_counter[g]} for g in RATING_GROUP_ORDER],
            "movie_duration_minutes": {
                "count": len(movie_minutes),
                "min": min(movie_minutes),
                "max": max(movie_minutes),
                "avg": round(sum(movie_minutes) / len(movie_minutes), 1),
                "median": movie_median,
            },
            "tv_duration_seasons": {
                "count": len(tv_seasons),
                "min": min(tv_seasons),
                "max": max(tv_seasons),
                "one_season_count": sum(1 for s in tv_seasons if s == 1),
                "multi_season_count": sum(1 for s in tv_seasons if s > 1),
                "distribution": {str(k): v for k, v in sorted(Counter(tv_seasons).items())},
            },
        },
        "records": compact_rows,
    }
    return payload


def main() -> None:
    data = build_data()
    json_str = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    header_comment = (
        "// File ini dihasilkan otomatis oleh scripts/clean_data.py dari netflix_titles.xlsx (sheet 'netflix_titles').\n"
        "// Enkoding UTF-8. Jangan edit manual; jalankan ulang skrip jika dataset berubah.\n"
    )
    js_content = f"{header_comment}window.NETFLIX_DATA = {json_str};\n"
    OUTPUT_JS.write_text(js_content, encoding="utf-8")

    size_kb = OUTPUT_JS.stat().st_size / 1024
    m = data["meta"]
    a = data["aggregates"]
    print(f"Berhasil membuat {OUTPUT_JS.name} ({size_kb:.1f} KB)")
    print(f"Total judul      : {m['total_titles']} (Movie: {m['movie_count']}, TV Show: {m['tv_show_count']})")
    print(f"Rentang date_add : {m['date_added_min']} s/d {m['date_added_max']} (2021: {m['titles_2021_added']} judul, bln {m['months_2021_covered']})")
    print(f"Rentang rilis    : {m['release_year_min']} s/d {m['release_year_max']}")
    print(f"Tukar rating/dur : {len(m['swapped_rating_duration'])} baris -> {[x['show_id'] for x in m['swapped_rating_duration']]}")
    print(f"Token negara kos : {m['country_empty_tokens_fixed']} baris dirapikan")
    print(f"Spasi/NBSP judul : {m['title_whitespace_fixed']} baris dirapikan")
    print(f"Duplikat judul   : {m['potential_duplicates']}")
    print(f"Null counts      : {m['null_counts']}")
    print(f"Puncak year_add  : {a['peak_year_added']}")
    print(f"Puncak release   : {a['peak_release_year']}")
    print(f"Top 5 Negara     : {a['top_countries'][:5]}")
    print(f"Top 5 Genre      : {a['top_genres'][:5]}")
    print(f"Rating groups    : {a['by_rating_group']}")
    print(f"Durasi Movie     : {a['movie_duration_minutes']}")
    print(f"Durasi TV Show   : { {k: v for k, v in a['tv_duration_seasons'].items() if k != 'distribution'} }")


if __name__ == "__main__":
    main()
