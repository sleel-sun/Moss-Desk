# 部署与后台常驻

本机（fnOS，非 root 账号 `fn-deepseek-harness`）无法使用系统级 systemd，因此沿用宿主其他服务的惯例：

- **常驻**：`nohup` 脱离终端运行 `node server/index.js`，进程托管给 init（PPID=1）。
- **开机自启**：当前用户 crontab 的 `@reboot` 条目（延迟 20 秒，等 `/vol1` 挂载完成）。
- **崩溃自愈**：当前用户 crontab 每 2 分钟执行一次看门狗，探测 `http://127.0.0.1:4310/api/health`，失败就自动重新拉起。
- 并发保护：所有 `start/stop/restart/watchdog` 通过 `logs/.serve.lock`（flock）串行化，看门狗不会与手动操作撞车。

## 一键启用

```bash
cd "/vol1/@appshare/fn-deepseek-harness/客服"
./deploy/serve.sh install
```

`install` 会：写入（幂等）crontab 条目 → 立即启动服务并等待健康检查通过。crontab 修改前会自动备份到 `logs/crontab.bak.<时间戳>`。

## 日常命令

| 命令 | 说明 |
| --- | --- |
| `./deploy/serve.sh status` | 查看进程、监听地址、健康检查、开机自启是否已安装 |
| `./deploy/serve.sh start` | 启动（已在运行则跳过；健康检查通过才返回成功） |
| `./deploy/serve.sh stop` | 停止（先 TERM，10 秒内未退出再 KILL） |
| `./deploy/serve.sh restart` | 重启 |
| `./deploy/serve.sh logs` | 查看最近 80 行日志（`logs` 可跟行数，如 `logs 200`） |
| `./deploy/serve.sh watchdog` | 手动跑一次看门狗（cron 每 2 分钟会自动跑） |
| `./deploy/serve.sh uninstall` | 移除 crontab 自启条目（不停止当前进程） |

也可以用 npm 脚本：`npm run service:start|stop|restart|status|install`。

## 当前部署信息

- 项目目录：`/vol1/@appshare/fn-deepseek-harness/客服`
- 监听：`0.0.0.0:4310`（本机 <http://127.0.0.1:4310>，局域网 <http://192.168.33.222:4310>，外网 <https://moos.rust.eu.org/>）
- 外网入口：<https://moos.rust.eu.org/> 由部署环境的反向代理 / 隧道转发到本机 4310（该层配置不在本仓库内；`http://` 自动 301 到 `https://`）
- 当前工作区：客服工作台（slug `support`），默认网站 key `support`
- 管理员账号：`admin@example.com`（示例邮箱与初始密码，登录后请在 设置 → 账号资料与密码 修改；密码不写入仓库，由部署者保管）
- 注册策略：公开注册已关闭（`deploy/serve.sh` 默认 `MOSS_ALLOW_REGISTRATION=0`，仅允许邀请链接加入）；需要临时开放时执行 `MOSS_ALLOW_REGISTRATION=1 ./deploy/serve.sh restart`，并同步 crontab 两行命令的环境变量前缀
- 日志：`logs/server.log`（超过 8MB 在下一次启动时轮转为 `server.log.1`）
- 看门狗输出：`logs/cron.log`
- PID：`logs/server.pid`；锁：`logs/.serve.lock`
- crontab 条目（位于用户 crontab 末尾，带起止标记）：

```cron
# >>> moss-desk 客服系统（自动追加，勿手改本段） >>>
@reboot sleep 20 && /vol1/@appshare/fn-deepseek-harness/客服/deploy/serve.sh start >> /vol1/@appshare/fn-deepseek-harness/客服/logs/cron.log 2>&1
*/2 * * * * /vol1/@appshare/fn-deepseek-harness/客服/deploy/serve.sh watchdog >> /vol1/@appshare/fn-deepseek-harness/客服/logs/cron.log 2>&1
# <<< moss-desk 客服系统 <<<
```

部署脚本自己定位 node：优先 `/var/apps/nodejs_v24/target/bin/node`（当前 Node v24.24），其次 `NODE_BIN` 环境变量与 `command -v node`，不依赖 cron 的 PATH。

实现要点：cron 拉起的进程是非 dumpable 的（setuid 过渡），同 uid 也读不到 `/proc/<pid>/cwd`、`/proc/<pid>/exe`，只有 `cmdline` 可读；因此脚本启动时使用**绝对脚本路径** `node "<项目>/server/index.js"`，`server_pids` 按「argv0 是 node + argv1 是项目 index.js 绝对路径」精确识别，当前 PID 同时记录在 `logs/server.pid`，避免误杀其它项目或无关 shell。

## 更新代码后上线

```bash
cd "/vol1/@appshare/fn-deepseek-harness/客服"
npm run build            # 改了前端才需要
./deploy/serve.sh restart
./deploy/serve.sh status
```

数据库与数据都在 `server/data/`（`moss.db`、`secret.key`、`uploads/`），重启与部署脚本不会改动它们；`server/data/*.db` 与 `backups/` 已忽略，不随代码提交。正式切换前的演示数据快照在 `backups/demo-20261228/`，可用于回滚。

## 改端口 / 监听地址

默认 `4310`、`0.0.0.0`。若需更改，在 crontab 两行命令前加环境变量前缀（两行保持一致），例如 `MOSS_PORT=4311 ... serve.sh start`，然后手动 `./deploy/serve.sh restart` 一次即可。

## 已验证

- `install` 幂等：重复执行 crontab 中只保留一组 moss-desk 条目（并生成备份）。
- `restart` / `stop` / `start` / `status` 正常；启动后 `/api/health` 返回 `{"status":"ok"}`。
- **崩溃自愈实测**：`kill -9` 杀掉服务进程后不做任何操作，cron 看门狗在下一轮（约 1 分钟内）检测到健康检查失败并自动拉起新进程，`logs/server.log` 记录 `watchdog: health check failed` → `started: pid=…`。
- 看门狗在服务健康时静默退出，不产生日志、不重复拉起进程。
- 局域网访问：`http://192.168.33.222:4310` 返回 200。
- 外网访问：<https://moos.rust.eu.org/> 返回 200，`/login`、`/site/support`、`/embed.js`、`/api/health` 均返回 200；经外网域名登录后后台生成的嵌入代码为 `https://moos.rust.eu.org/embed.js`。
- 正式环境配置（2026-12-28）：已清除演示租户与演示账号，创建「客服工作台」（`support`）与管理员 `admin@example.com`；验证旧演示账号登录 401、`/api/auth/register` 403、新管理员登录 200、`/api/auth/config` 返回 `registrationOpen:false` 且 `demoAccount:null`；当前数据为 1 租户 / 1 管理员 / 1 默认网站，业务数据为空。

## 运维提示

- 服务监听 `0.0.0.0` 且对公网（<https://moos.rust.eu.org/>）开放；当前已关闭公开注册并清除演示账号，仍建议登录后尽快修改示例邮箱与初始密码，并定期备份 `server/data/`（数据库、`secret.key`、上传文件）与 `backups/`。
- 如需临时维护：`./deploy/serve.sh uninstall` 先移除看门狗，避免看门狗把停掉的服务又拉起来；维护完再 `install`。
- 如果要迁移到有 root 的机器，可改为 systemd unit，运行命令等价于：在项目目录执行 `node server/index.js`。
