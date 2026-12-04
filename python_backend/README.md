# Metabase SheetFlow — Python FastAPI + Selenium Reference Backend

This directory provides the local Python FastAPI + Selenium + Chrome CDP + `pandas`/`openpyxl` implementation matching the Windows/local workflow (`H:\My Drive\Python\all_raw_data_download` and `H:\My Drive\Python\Back Office\...`), alongside the live Node.js + Playwright CDP server (`server.ts`) that powers the AI Studio web preview.

## Setup

```bash
cd python_backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS / Linux:
source .venv/bin/activate

pip install -r requirements.txt
```

## Environment Variables (Optional)

Set credentials in `.env` (never hardcode real passwords in source files):

```env
METABASE_USERNAME=your.email@company.com
METABASE_PASSWORD=your_password
METABASE_RAW_DOWNLOAD_DIR=H:\My Drive\Python\all_raw_data_download
METABASE_OPEN_ORDERS_FILE=H:\My Drive\Python\Back Office\open_order_details.xlsx
METABASE_SERVED_DETAILS_FILE=H:\My Drive\Python\Back Office\served_details_this_month.xlsx
```

## Run FastAPI Server

```bash
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

## Selector & Session Notes

- **Login selectors**: `By.NAME, "username"`, `By.NAME, "password"`, and `//span[normalize-space()='Sign in']`.
- **Metabase export selectors**:
  1. `svg.Icon-download[aria-label='download icon']` -> parent `./ancestor::button[1]` (scrolled to center, 1s settle).
  2. Format selection: `//span[normalize-space()='.xlsx']`.
  3. Final confirmation: `//button[.//span[normalize-space()='Download']]`.
- **Download polling**: Snapshots existing `.xlsx` files + `os.path.getmtime` before navigation, waits for `.crdownload` files to disappear for up to 120s, selects newest file, and atomically replaces `target_file` via `os.replace`.
- **Process cleanup**: `driver.quit()` is always executed in `finally:` so Chrome never leaks orphan processes.
