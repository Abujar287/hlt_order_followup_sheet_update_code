import os
import time
from typing import Callable, Dict, List, Optional
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


LogCallback = Callable[[str, str, str], None]

DEFAULT_LOGIN_URL = "https://metabase.sheba.xyz/auth/login?redirect=%2F"
DEFAULT_REPORT_URL = (
    "https://metabase.sheba.xyz/question/289-open-orer-details"
    "?schedule_date=&order_media=&order_status=&master_category_name=&Created_by_namee="
)
DEFAULT_DOWNLOAD_DIR = r"H:\My Drive\Python\Back Office\website"


def _snapshot_xlsx_mtimes(download_dir: str) -> Dict[str, float]:
    snapshot: Dict[str, float] = {}
    if not os.path.isdir(download_dir):
        return snapshot
    for name in os.listdir(download_dir):
        if name.lower().endswith(".xlsx"):
            full_path = os.path.join(download_dir, name)
            if os.path.isfile(full_path):
                snapshot[full_path] = os.path.getmtime(full_path)
    return snapshot


def run_metabase_download(
    username: str,
    password: str,
    login_url: str = DEFAULT_LOGIN_URL,
    report_url: str = DEFAULT_REPORT_URL,
    download_dir: str = DEFAULT_DOWNLOAD_DIR,
    log: Optional[LogCallback] = None,
    headless: bool = False,
) -> str:
    def emit(level: str, step: str, message: str) -> None:
        if log:
            log(level, step, message)

    os.makedirs(download_dir, exist_ok=True)

    chrome_options = Options()
    if headless:
        chrome_options.add_argument("--headless=new")
    chrome_options.add_argument("--no-sandbox")
    chrome_options.add_argument("--disable-dev-shm-usage")
    chrome_options.add_argument("--window-size=1440,900")
    chrome_options.add_experimental_option(
        "prefs",
        {
            "download.default_directory": download_dir,
            "download.prompt_for_download": False,
            "download.directory_upgrade": True,
        },
    )

    driver = webdriver.Chrome(options=chrome_options)
    wait = WebDriverWait(driver, 60)

    try:
        driver.execute_cdp_cmd(
            "Page.setDownloadBehavior",
            {"behavior": "allow", "downloadPath": download_dir},
        )

        # 1st Link: Open login page & enter username + password
        emit("info", "1st Link", f"Opening login page: {login_url}")
        driver.get(login_url)

        username_field = wait.until(EC.visibility_of_element_located((By.NAME, "username")))
        username_field.clear()
        username_field.send_keys(username)

        password_field = wait.until(EC.visibility_of_element_located((By.NAME, "password")))
        password_field.clear()
        password_field.send_keys(password)

        sign_in_btn = wait.until(
            EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='Sign in']"))
        )
        sign_in_btn.click()
        wait.until(lambda d: "/auth/login" not in d.current_url)
        emit("success", "Logged In", f"Login succeeded ({driver.current_url})")

        # 2nd Link: Snapshot, navigate, wait & export .xlsx into download_dir
        before_files = _snapshot_xlsx_mtimes(download_dir)
        emit("info", "2nd Link", f"Opening report URL: {report_url}")
        driver.get(report_url)
        wait.until(lambda d: "/question/289-open-orer-details" in d.current_url)
        wait.until(lambda d: d.execute_script("return document.readyState") == "complete")
        time.sleep(10)

        download_icon = wait.until(
            EC.presence_of_element_located(
                (By.CSS_SELECTOR, "svg.Icon-download[aria-label='download icon']")
            )
        )
        export_button = download_icon.find_element(By.XPATH, "./ancestor::button[1]")
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", export_button)
        time.sleep(1)
        export_button.click()
        emit("info", "Export", "Download clicked")

        xlsx_option = wait.until(
            EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='.xlsx']"))
        )
        xlsx_option.click()

        final_download_btn = wait.until(
            EC.element_to_be_clickable((By.XPATH, "//button[.//span[normalize-space()='Download']]"))
        )
        final_download_btn.click()

        downloaded_file: Optional[str] = None
        for _ in range(120):
            time.sleep(1)
            entries = os.listdir(download_dir)
            if any(name.lower().endswith(".crdownload") for name in entries):
                continue

            candidates: List[str] = []
            for name in entries:
                if not name.lower().endswith(".xlsx"):
                    continue
                full_path = os.path.join(download_dir, name)
                if not os.path.isfile(full_path):
                    continue
                mtime = os.path.getmtime(full_path)
                if full_path not in before_files or mtime > before_files[full_path]:
                    candidates.append(full_path)

            if candidates:
                downloaded_file = max(candidates, key=os.path.getmtime)
                break

        if not downloaded_file:
            emit("error", "Download Failed", "Download failed")
            raise TimeoutError("Timed out waiting for .xlsx download.")

        emit("success", "Saved", f"Saved: {downloaded_file}")
        return downloaded_file
    finally:
        driver.quit()
        emit("info", "Cleanup", "Browser closed cleanly.")
