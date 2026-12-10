# 文化地理学 AI 学情前后测

Render Web Service 的 Root Directory 设为 `ai-survey`，Build Command 为 `node --check server.cjs && node --check app.js`，Start Command 为 `npm start`。使用 Node 24。设置 `ADMIN_PASSWORD` 为教师专用强口令。将 `SURVEY_DATA` 设为 Render 持久磁盘上的目录，例如 `/var/data/ai-survey`，以跨重启保留答卷。学生端 `/`，教师端 `/teacher`。

本项目数据库独立于互评系统。旧站答卷需核查后单独迁移，数据库及口令不进入 GitHub。
