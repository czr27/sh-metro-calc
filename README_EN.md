# Shanghai Metro Pass Optimizer (`sh_metro_calc`)

[简体中文](./README.md) | English

> An optimal pass-purchasing and commute planner tailored for Shanghai Metro's 2026 fare policy (35 / 45 / 60 / 90-ride passes, 10% discount after ¥90/month, and ¥1 bus-metro transfer discount). Ships with both a **Flask Web App** and a **WeChat Mini Program**.

## UI Preview

![Shanghai Metro Pass Optimizer Web UI](./docs/screenshots/web-ui.png)

## Features

- **2026 Fare Policy Modeling**: Accurately models 35 / 45 / 60 / 90-ride passes, validity periods, monthly ¥90 threshold 10% discounts, and ¥1 transfer discounts.
- **Global Optimal Mixed-Pass Solver**: Accounts for holiday/workday calendars, custom schedules, leave/overtime overrides, and existing passes to compute the lowest-cost 365-day purchasing & activation schedule compared against baseline strategies.
- **418-Station Metro Graph & Fare Estimator**: Includes 21 lines and 418 stations with official edge distances for automatic origin-destination fare estimation.
- **Web + WeChat Mini Program**: Run locally or over LAN via Flask (`web_app.py`), or import `miniprogram/` into WeChat DevTools.

## Requirements

- **Web**: Windows 10 / 11 (or macOS / Linux), Python 3.8+ (`Flask`)
- **Mini Program (Optional)**: WeChat DevTools

## Quick Start

### 1. Run Web App

```bash
# 1. Clone repository
git clone https://github.com/czr27/sh-metro-calc.git
cd sh-metro-calc

# 2. Install dependency
pip install flask

# 3. (Optional) Copy environment template
copy .env.example .env

# 4. Start server (or double-click 启动.bat on Windows)
python web_app.py
```

Open `http://127.0.0.1:61591/` in your browser.

### 2. Configure WeChat Mini Program (Optional)

1. Copy `miniprogram/project.config.example.json` to `miniprogram/project.config.json` and fill in your `appid`.
2. Copy `miniprogram/env.example.js` to `miniprogram/env.local.js` and optionally set your WeChat CloudBase `CLOUD_ENV_ID`.
3. Open `miniprogram/` in WeChat DevTools.

## Project Structure

```text
sh_metro_calc/
├── 启动.bat                      # Windows one-click launcher
├── web_app.py                    # Flask Web server (default port 61591)
├── web_ui.html                   # Web frontend UI
├── optimizer.py                  # Optimal pass mix & daily strategy solver
├── metro_data.py                 # Shanghai Metro graph & fare estimator
├── holiday_service.py            # Public holiday & adjusted workday calendar
├── data/                         # Metro/holiday datasets & profiles.example.json
├── miniprogram/                  # WeChat Mini Program source & sanitized config templates
└── docs/screenshots/             # UI preview screenshots
```

## Changelog

### v1.0.0 (2026-12-03)
- Initial public release with 2026 policy mixed-pass optimization, 418-station fare estimation, daily strategy calendar, holiday calendar sync, and Web + Mini Program dual clients.

## Author & License

- **Author**: [czr27](https://github.com/czr27)
- **Email**: [czr27@qq.com](mailto:czr27@qq.com)
- **GitHub**: https://github.com/czr27
- **License**: [CC BY-NC-SA 4.0](./LICENSE) (Attribution-NonCommercial-ShareAlike 4.0 International — **Strictly for personal study and non-commercial use only**)

## Support & Sponsor

If you find this project helpful, please consider giving it a **⭐ Star** in the top-right corner! Your support keeps this project alive and growing. You can also buy the author a coffee via WeChat Sponsor ☕:

<p align="center">
  <img src="https://raw.githubusercontent.com/czr27/.github/main/assets/wechat-sponsor.jpg" width="200" alt="WeChat Sponsor QR Code" />
</p>
