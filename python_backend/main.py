import os
from datetime import datetime, timezone
from typing import Dict, List, Optional
from urllib.parse import urlparse

import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from metabase_runner import (
    DEFAULT_DOWNLOAD_DIR,
    DEFAULT_LOGIN_URL,
    DEFAULT_REPORT_URL,
    run_metabase_download,
)

load_dotenv()

app = FastAPI(title="Metabase Downloader Backend", version="1.0.0")


class RunRequest(BaseModel):
    login_url: str = DEFAULT_LOGIN_URL
    report_url: str = DEFAULT_REPORT_URL
    download_dir: str = DEFAULT_DOWNLOAD_DIR
    username: Optional[str] = None
    password: Optional[str] = None
    headless: bool = True


def _validate_same_host(login_url: str, report_url: str) -> None:
    p1 = urlparse(login_url)
    p2 = urlparse(report_url)
    if p1.scheme not in ("http", "https") or p2.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http/https URLs are supported.")
    if not p1.hostname or p1.hostname != p2.hostname:
        raise HTTPException(status_code=400, detail="Both links must use the same Metabase host.")


def _parse_xlsx_with_pandas(file_path: str) -> List[Dict]:
    excel = pd.ExcelFile(file_path, engine="openpyxl")
    sheets: List[Dict] = []
    for sheet_name in excel.sheet_names:
        df = pd.read_excel(excel, sheet_name=sheet_name)
        df = df.where(pd.notnull(df), None)
        columns = [str(c) for c in df.columns.tolist()]
        rows = df.to_dict(orient="records")
        sheets.append(
            {
                "name": sheet_name,
                "rowCount": len(rows),
                "columnCount": len(columns),
                "columns": columns,
                "rows": rows,
            }
        )
    return sheets


@app.post("/api/python/run")
def run_job(payload: RunRequest):
    username = payload.username or os.getenv("METABASE_USERNAME", "")
    password = payload.password or os.getenv("METABASE_PASSWORD", "")
    if not username or not password:
        raise HTTPException(status_code=400, detail="Username and password are required.")

    _validate_same_host(payload.login_url, payload.report_url)

    logs: List[Dict] = []

    def log_cb(level: str, step: str, message: str) -> None:
        logs.append(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "level": level,
                "step": step,
                "message": message,
            }
        )

    saved_file = run_metabase_download(
        username=username,
        password=password,
        login_url=payload.login_url,
        report_url=payload.report_url,
        download_dir=payload.download_dir,
        log=log_cb,
        headless=payload.headless,
    )

    sheets = _parse_xlsx_with_pandas(saved_file)
    return {
        "logs": logs,
        "report": {
            "targetFilename": os.path.basename(saved_file),
            "savedPath": saved_file,
            "fileSizeBytes": os.path.getsize(saved_file),
            "sheets": sheets,
        },
    }


@app.get("/api/python/download")
def download_file(filename: str):
    safe_name = os.path.basename(filename)
    resolved = os.path.abspath(os.path.join(DEFAULT_DOWNLOAD_DIR, safe_name))
    base = os.path.abspath(DEFAULT_DOWNLOAD_DIR)
    if not resolved.startswith(base + os.sep) or not os.path.isfile(resolved):
        raise HTTPException(status_code=404, detail="File not found in download directory.")
    return FileResponse(resolved, filename=safe_name)
