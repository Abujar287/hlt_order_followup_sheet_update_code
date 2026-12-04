import getpass
import importlib.util
import os
import subprocess
import sys
import time


def ensure_selenium() -> None:
    if importlib.util.find_spec("selenium") is None:
        print("Installing selenium (first time only)...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "selenium"])


ensure_selenium()

from selenium import webdriver  # noqa: E402
from selenium.webdriver.chrome.options import Options  # noqa: E402
from selenium.webdriver.common.by import By  # noqa: E402
from selenium.webdriver.support import expected_conditions as EC  # noqa: E402
from selenium.webdriver.support.ui import WebDriverWait  # noqa: E402

LOGIN_URL = "https://metabase.sheba.xyz/auth/login?redirect=%2F"
REPORT_URL = (
    "https://metabase.sheba.xyz/question/289-open-orer-details"
    "?schedule_date=&order_media=&order_status=&master_category_name=&Created_by_namee="
)
DOWNLOAD_DIR = r"H:\My Drive\Python\Back Office\website"


def main() -> None:
    username = input("Metabase Username / Email: ").strip()
    password = getpass.getpass("Metabase Password (typing is hidden, press Enter): ")

    os.makedirs(DOWNLOAD_DIR, exist_ok=True)
    before_files = {
        os.path.join(DOWNLOAD_DIR, f): os.path.getmtime(os.path.join(DOWNLOAD_DIR, f))
        for f in os.listdir(DOWNLOAD_DIR)
        if f.lower().endswith(".xlsx")
    }

    chrome_options = Options()
    chrome_options.add_argument("--window-size=1440,900")
    chrome_options.add_experimental_option(
        "prefs",
        {
            "download.default_directory": DOWNLOAD_DIR,
            "download.prompt_for_download": False,
            "download.directory_upgrade": True,
        },
    )

    driver = webdriver.Chrome(options=chrome_options)
    wait = WebDriverWait(driver, 60)

    try:
        driver.execute_cdp_cmd(
            "Page.setDownloadBehavior",
            {"behavior": "allow", "downloadPath": DOWNLOAD_DIR},
        )

        print("Opening 1st Link (Login)...")
        driver.get(LOGIN_URL)
        wait.until(EC.visibility_of_element_located((By.NAME, "username"))).send_keys(username)
        wait.until(EC.visibility_of_element_located((By.NAME, "password"))).send_keys(password)
        wait.until(EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='Sign in']"))).click()
        wait.until(lambda d: "/auth/login" not in d.current_url)
        print("Logged in successfully.")

        print("Opening 2nd Link (Report)...")
        driver.get(REPORT_URL)
        wait.until(lambda d: "/question/289-open-orer-details" in d.current_url)
        wait.until(lambda d: d.execute_script("return document.readyState") == "complete")
        time.sleep(10)

        icon = wait.until(
            EC.presence_of_element_located(
                (By.CSS_SELECTOR, "svg.Icon-download[aria-label='download icon']")
            )
        )
        btn = icon.find_element(By.XPATH, "./ancestor::button[1]")
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", btn)
        time.sleep(1)
        btn.click()

        wait.until(EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='.xlsx']"))).click()
        try:
            WebDriverWait(driver, 8).until(
                EC.element_to_be_clickable((By.XPATH, "//button[.//span[normalize-space()='Download']]"))
            ).click()
        except Exception:
            pass

        downloaded = None
        for _ in range(120):
            time.sleep(1)
            entries = os.listdir(DOWNLOAD_DIR)
            if any(f.lower().endswith(".crdownload") for f in entries):
                continue
            candidates = [
                os.path.join(DOWNLOAD_DIR, f)
                for f in entries
                if f.lower().endswith(".xlsx")
                and (
                    os.path.join(DOWNLOAD_DIR, f) not in before_files
                    or os.path.getmtime(os.path.join(DOWNLOAD_DIR, f))
                    > before_files[os.path.join(DOWNLOAD_DIR, f)]
                )
            ]
            if candidates:
                downloaded = max(candidates, key=os.path.getmtime)
                break

        if downloaded:
            print(f"Saved: {downloaded}")
        else:
            print("Download failed (timed out after 120s).")
    finally:
        driver.quit()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Error: {exc}")
    input("\nPress Enter to close...")
