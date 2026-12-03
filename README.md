# 上海地铁次卡最优规划器（sh_metro_calc）

简体中文 | [English](./README_EN.md)

> 针对上海地铁 2026 新政（35 / 45 / 60 / 90 次卡、自然月满 90 元 9 折、公交换乘立减 1 元）打造的最优购卡与通勤规划工具，提供 **PC/手机 Web 服务（Flask）** 与 **微信小程序** 双端支持，内置动态规划/混合策略求解与逐日策略日历。

## 界面预览

![上海地铁次卡最优规划器 Web 界面](./docs/screenshots/web-ui.png)

## 功能特性

- **2026 新政精确建模**：内置 35 / 45 / 60 / 90 次卡价格与有效期规则，精准叠加自然月累计满 90 元 9 折及公交-地铁换乘立减 1 元优惠。
- **全局最优混合购卡求解**：综合通勤规律（国定工作日/自定义周期/单次出行/请假与加班）、已有次卡与本月累计消费，自动计算 365 天（或自定义周期）内总花费最低的购卡与激活排期，并与纯刷交通卡、固定月卡等基线方案直观对比。
- **418 站点地铁票价图谱**：内置上海地铁 21 条线路 418 个站点拓扑与官方边距数据，支持按起止站自动估算单程票价。
- **Web + 微信小程序双端可用**：PC 端通过 Flask 一键启动本地与局域网服务；小程序端（`miniprogram/`）支持本地与云开发模式（可选配置）。

## 环境要求

- **Web 端**：Windows 10 / 11（或 macOS / Linux），Python 3.8+（依赖 `Flask`）
- **小程序端（可选）**：微信开发者工具

## 快速开始

### 1. Web 端运行

```bash
# 1. 克隆仓库
git clone https://github.com/czr27/sh-metro-calc.git
cd sh-metro-calc

# 2. 安装依赖
pip install flask

# 3. （可选）复制环境变量模板
copy .env.example .env

# 4. 启动服务（Windows 也可直接双击 启动.bat）
python web_app.py
```

启动后在浏览器访问 `http://127.0.0.1:61591/`。

### 2. 微信小程序端配置（可选）

1. 将 `miniprogram/project.config.example.json` 复制为 `miniprogram/project.config.json`，并填入你自己的微信小程序 `appid`。
2. 将 `miniprogram/env.example.js` 复制为 `miniprogram/env.local.js`，按需填入微信云开发环境 ID（留空则自动回退本地存储）。
3. 使用微信开发者工具导入 `miniprogram/` 目录即可预览或调试。

## 目录结构

```text
sh_metro_calc/
├── 启动.bat                      # Windows 一键启动脚本
├── web_app.py                    # Flask Web 服务入口（默认端口 61591）
├── web_ui.html                   # Web 端交互界面
├── optimizer.py                  # 最优购卡与逐日通勤策略求解引擎
├── metro_data.py                 # 上海地铁站点图谱与票价估算模块
├── holiday_service.py            # 法定节假日与调休工作日历服务
├── data/                         # 站点/票价/节假日数据及 profiles.example.json
├── miniprogram/                  # 微信小程序源码与脱敏配置模板
└── docs/screenshots/             # 界面预览截图
```

## 更新日志

### v1.0.0 (2026-12-03)
- 初始公开发布：支持上海地铁 2026 新政最优混选购卡求解、418 站起止票价估算、逐日策略日历、节假日自动适配及 Web + 微信小程序双端运行。

## 作者与许可

- **作者**：[czr27](https://github.com/czr27)
- **邮箱**：[czr27@qq.com](mailto:czr27@qq.com)
- **GitHub**：https://github.com/czr27
- **开源协议**：[CC BY-NC-SA 4.0](./LICENSE)（署名-非商业性使用-相同方式共享 4.0 国际许可协议，**仅供个人学习与非商业用途，严禁任何商业使用**）

## 支持与赞赏

如果这个项目对你有帮助，欢迎点亮右上角的 **⭐ Star** 支持一下！你的鼓励是持续维护与更新的最大动力。也欢迎通过微信扫码赞赏，请作者喝杯咖啡 ☕：

<p align="center">
  <img src="https://raw.githubusercontent.com/czr27/.github/main/assets/wechat-sponsor.jpg" width="200" alt="微信赞赏码" />
</p>
