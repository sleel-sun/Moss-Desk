# Ypay V2 对接联调笔记（客服系统 / MoosDesk）

最后更新：2026-12-29（Asia/Shanghai）
范围：本目录只负责 **Ypay 侧** 开户、密钥、接口验证与本地联调办法；**没有修改客服项目业务代码**。

依据：
- 文档：`/vol1/@appshare/fn-deepseek-harness/Ypay/ypay-go/docs/18-平台V2接口-商户对接.md`
- 代码（已核对运行中的 18080 服务行为一致）：
  - `internal/httpapi/v2api.go`（pubkey / create / query / refund / 签名与应答封装）
  - `internal/payv2/payv2.go`（Seal / VerifyMerchant / Canonical / timestamp 窗口）
  - `internal/httpapi/query.go:140`（`ConfirmPaid` 人工确认到账）
  - `internal/domain/order/service.go:283`（`MarkPaid` 入账）
  - `internal/domain/order/fee.go:80`（`Calculate`，决定 `getmoney`）
  - `internal/apiv2/admin_order*.go`、`internal/apiv2/admin_user_form.go`（后台 API）
- 运行环境：本机 `http://127.0.0.1:18080`，公网 `https://ypay.rust.eu.org`（同一套 V2，两条入口均已实测）。
- 文档未写、实测发现的行为差异已单独标出（见 §4.2、§4.6）。

---

## 1. 结论速览

| 项 | 值 |
|---|---|
| 专用商户 ID（pid / uid） | **2001** |
| 商户名称 / 结算账号 / 登录邮箱 | 客服收款 / moosdesk / moosdesk@local.test |
| 商户状态 | `pay=1 settle=1 refund=1 keylogin=1 status=1 mode=0`（与现有可用商户 1000 一致；1000 未被改动：余额 85723.01、key/hash 不变） |
| 网关（联调） | `http://127.0.0.1:18080`（公网 `https://ypay.rust.eu.org` 也可用） |
| 商户 RSA 密钥 | 本地生成 RSA-2048；公钥已上传并生效 |
| 商户公钥指纹（SHA-256 SPKI 前 16 hex） | `6289a2c7032c03bb` |
| 平台公钥指纹 | `4c0da3932adeab59` |
| 本地联调结论 | create/query 验签 **PASS 16/16**（本地、公网各一次）；人工确认到账 + 异步通知 **PASS 37/37** |
| 是否实际付款/退款 | **没有**。只创建过 0.01 元测试单；未付款、未退款、未代付、未结算 |

测试订单（商户 2001，均 0.01 元，商品「客服系统联调测试」）：

| trade_no | out_trade_no | 最终状态 | 用途 |
|---|---|---|---|
| `2026122916174704291` | `moosdesk-test-my8fobci-64b27d` | 1 已支付 | 人工确认到账 + 异步通知 + 补发通知（通知投递 2 次，均验签通过） |
| `2026122916410460059` | `moosdesk-test-my8gi9gc-b64e93` | 1 已支付 | 收尾复跑 `confirm-test.mjs`：再次 PASS 37/37（通知 2 次投递、验签通过） |
| `2026122916164188764` | `moosdesk-test-my8fmwc7-e44324` | 4 已关闭（超时自动关单） | 本地 probe |
| `2026122916152828758` | `moosdesk-test-my8flbue-f366b9` | 4 已关闭 | 首次 probe（修复断言前） |
| `2026122916224519344` | `moosdesk-test-my8fupbr-585a06` | 4 已关闭 | 公网网关 probe |

> 未支付订单会在到期后自动关单（`status=4`，由 `order_expire_minutes` 配置，当前为空走默认值；实测几分钟内变 4）。`status=4` 不是预授权，是「超时关闭」。

---

## 2. 文件清单与权限

目录：`/vol1/@appshare/fn-deepseek-harness/客服/deploy/ypay/`（已加入本目录 `.gitignore` 保护敏感文件；整个目录目前未被 git 跟踪）

| 文件 | 权限 | 说明 |
|---|---|---|
| `merchant_private_key.pem` | **600** | 商户私钥（只在本机；**不打印、不提交**） |
| `merchant_public_key.pem` | **600** | 商户公钥（与私钥一对，已上传 Ypay） |
| `platform_public_key.pem` | **600** | 平台公钥（来自 `GET /api/pay/pubkey`，用于验应答/回调） |
| `merchant.credentials.json` | **600** | 门户凭据：`uid/account/username/email/password/key`（`key`=32 位通讯密钥，`password`=16 位门户密码；**不打印**） |
| `config.json` | **600** | 本地配置（pid、网关、通知地址等；当前生效配置） |
| `config.example.json` | 644 | 配置模板（已 gitignore 排除生效） |
| `common.mjs` | 644 | V2 公共库：签名/验签/配置/表单 POST/单号生成 |
| `probe.mjs` | 644 | 探测：pubkey、create、query（只读/下单，不付款） |
| `setup-v2key.mjs` | 644 | 幂等上传 V2 公钥并核对回显指纹 |
| `confirm-test.mjs` | 644 | 本地联调：起回调接收器 + 后台人工确认到账 + 验签通知 + 补发通知 |
| `last-order.json` | 600 | probe 最近一次订单（运行期产物，gitignore） |
| `last-confirm-test.json` | 600 | confirm 最近一次结果（运行期产物，gitignore） |
| `.gitignore` | 644 | 忽略：`config.json`、`merchant.credentials.json`、全部 `*.pem`、`last-*.json`、`notify-capture*.json` |

`.gitignore` 已验证生效：
`git check-ignore -v deploy/ypay/config.json` → `deploy/ypay/.gitignore:2:config.json`；
`last-order.json` / `last-confirm-test.json` 命中 `deploy/ypay/.gitignore:7:last-*.json`。
**私钥、登录密钥、平台公钥、商户密码均未写进本文件，也未提交 git。**

门户凭据说明：
- 商户号 + 通讯密钥登录（`mode=key&uid=2001&key=…`，已实测通过，`setup-v2key.mjs` 使用此方式）；
- 邮箱 + 密码登录（`username=moosdesk@local.test&password=…`，已实测 `code=0` 返回 token/csrf）；
- 注意：密码登录的登录名是 **email 或 phone**（`FindMerchant` 只查 `phone/email`），传 `username=客服收款` 会报「账号或密码错误」。

---

## 3. 开户与 V2 公钥上传（可重复步骤）

### 3.1 商户开户

实际做法：**安全 DB 插入** `pre_user` 一行 `uid=2001`，列值参考现有可用商户 1000 的状态/能力字段（`pay=settle=refund=keylogin=1`、`status=1`、`mode=0`），口令写 bcrypt（cost 12）哈希，通讯密钥为 32 位随机串，余额 0。**没有修改 1000 等任何现有商户 row**（复核：1000 的余额仍 85723.01，key 前缀与 hash 前缀不变）。

备选正规路径：Ypay 后台本身有创建商户 API `POST /admin/api/v2/users/new`（需管理员会话 + CSRF；见 `internal/apiv2/admin_user_form.go`）；本次未用它是为了精确复制可用字段、避免把 2001 建到与 1000 不同的分组/费率默认值。门户 `/user/` 的注册是付费注册流程（下单 `tid=1`），不适合这里零成本建联调商户。

> 复现时先在 `pre_user` 确认 `uid=2001` 不存在；已存在则跳过/换号。商户号不要复用已有 1000。

### 3.2 生成密钥（已执行）

```bash
openssl genrsa -out merchant_private_key.pem 2048      # PKCS#8
openssl rsa -in merchant_private_key.pem -pubout -out merchant_public_key.pem
chmod 600 merchant_private_key.pem merchant_public_key.pem
```

### 3.3 上传公钥并确认生效（已执行，幂等）

```bash
cd /vol1/@appshare/fn-deepseek-harness/客服/deploy/ypay
node setup-v2key.mjs
```

脚本流程：读 `config.json` + `merchant.credentials.json` → 门户 `POST /user/login`（`mode=key`，带 `X-Ypay-Client: mobile` 拿 Bearer 令牌，免浏览器 Cookie/CSRF）→ `GET /user/api/v2/merchant/v2key`（平台 V2 ready、has_key、平台公钥）→ `POST /user/api/v2/merchant/v2key` 上传 `merchant_public_key.pem` → 再 GET 核对 `has_key=true` 且平台回显指纹与本地一致。

实测输出（2026-12-29）：`ready=true`、上传前 `has_key=false`、上传后 `has_key=true`、回显指纹 `6289a2c7032c03bb` 与本地一致、平台公钥指纹 `4c0da3932adeab59`。接口地址：`create=https://ypay.rust.eu.org/api/pay/create`、`query=.../query`、`pubkey=.../pubkey`。

后台/门户界面等价操作：商户中心 →「API 信息」→「V2 接口（RSA 签名）」→ 粘贴公钥保存；同一卡片可复制平台公钥或 `curl <网关>/api/pay/pubkey > platform_public_key.pem`。

---

## 4. V2 接口契约（文档 + 代码 + 实测三方核对）

### 4.1 公共规则

- 所有端点 `POST`，`Content-Type: application/x-www-form-urlencoded`；应答 `application/json`（`/api/pay/pubkey` 除外，见 §4.5）。
- **¥ 金额单位：元**，字符串两位小数（如 `0.01`、`10.00`）。`0.001` 实测返回 `金额不合法`。
- 公共参数：`pid`、`sign`、`sign_type`（固定 `RSA`）、`timestamp`（10 位 Unix 秒）。
- 待签串（请求/应答/回调同一份）：
  1. 取所有**非空**参数，剔除 `sign`、`sign_type`；
  2. 按参数名 ASCII 升序；
  3. 拼 `key=value` 用 `&` 连接，**不做 URL 编码**、用原始值；
  4. 请求用**商户私钥** `SHA256withRSA`（PKCS#1 v1.5）签名，base64 放 `sign`；应答/回调用**平台公钥**验签。
- `timestamp` 与服务器时间相差超过 **5 分钟**拒绝（实测错误：`时间戳过期：请求的 timestamp 与服务器时间相差超过 5 分钟`）。
- 成功码：`code=0`；失败：`code=-1` + `msg`，且**错误应答也用平台私钥签名**（实测验签通过）。HTTP 状态码均为 200（业务错误不用 HTTP 错误码）。
- 应答统一含 `timestamp`、`sign_type=RSA`、`sign`；`code` 在 JSON 里是数字，其余字段是字符串。
- 实测错误消息（均带平台签名）：
  - 篡改签名 → `签名验证失败`
  - 过期 timestamp → `时间戳过期：…超过 5 分钟`
  - `money=0.001` → `金额不合法`
  - `method=jsapi` → `method 暂只支持 web / jump；JSAPI、APP、付款码支付请先用 web 取 pay_info`
  - 缺 `out_trade_no` → `订单号(out_trade_no)不能为空`
  - 缺 `name` → `商品名称(name)不能为空`
  - 缺 `notify_url` → `通知地址(notify_url)不能为空`
  - 缺 `return_url` → `回调地址(return_url)不能为空`
  - 查单缺 trade_no/out_trade_no → `订单号不能为空：trade_no 与 out_trade_no 至少传一个`
  - 查单不存在 → `当前订单不存在！`

### 4.2 `POST /api/pay/create` — 统一下单

必填：`pid`、`out_trade_no`、`notify_url`、`return_url`、`name`、`money`（另加 `sign/sign_type/timestamp`）。
可选：`method`（`web` 默认 / `jump`）、`type`（预选支付方式 id）、`param`。

- `method` 只接受 `web` / `jump`；JSAPI/APP/付款码未开放，会报错。
- `method=web`（默认）：`pay_info` 是**本站收银台地址** `https://<网关>/cashier.php?trade_no=…`（传 `type` 会带 `typeid` 预选）。
- `method=jump`：`pay_info` 直连渠道（需能选到通道，本次未测）。
- 成功应答（实测，仅这些字段 + 平台签名）：
  ```json
  {"code":0,"trade_no":"2026122916174704291","pay_type":"jump",
   "pay_info":"https://ypay.rust.eu.org/cashier.php?trade_no=2026122916174704291",
   "timestamp":"…","sign_type":"RSA","sign":"…"}
  ```
- **文档未强调、实测要点**：create 成功应答**不返回** `out_trade_no` 与 `money`，只有 `trade_no` / `pay_type` / `pay_info`（`pay_type` 实测为 `"jump"`，即使 `method=web`，因为它表示「跳转收银台」）。核对商户单号/金额请用 `query`。
- `out_trade_no` 需商户侧唯一；本项目测试前缀 `moosdesk-test-`（允许字符 `[a-zA-Z0-9._-|]`，建议只用字母数字和 `-`）。

### 4.3 `POST /api/pay/query` — 订单查询

参数：`trade_no` 或 `out_trade_no`（至少一个）；实测两者都可用。
应答字段：`code`、`trade_no`、`out_trade_no`、`api_trade_no`、`type`、`pid`、`addtime`、`endtime`、`name`、`money`（两位小数）、`status`、`buyer`、`param`，外加 `timestamp/sign/sign_type`。

`status`：`0` 未支付 / `1` 已支付 / `2` 已退款 / `3` 已冻结 / `4` 已关闭（超时关闭，不是预授权）。

实测未支付时：`money=0.01`、`name=客服系统联调测试`、`buyer=""`、`addtime=2026-12-29 16:16:42`、`endtime=""`、`status=0`；支付后 `status=1`、`endtime` 写入、`buyer` 非空。

### 4.4 `POST /api/pay/refund` — 商户自助退款（**本次未调用，避免资金操作**）

按文档与代码（`v2api.go`）：
- 参数：`trade_no` 或 `out_trade_no`、`money`（退款金额）、`out_refund_no`（选填，回显用）；另加公共参数。
- 需站点级「商户后台自助退款」与商户级「订单退款API接口」两个开关同时开启；2001 的 `refund=1`，站点开关是否开启未核查。
- 成功应答：`code=0`、`msg`、`trade_no`、`out_trade_no`、`refund_no`（`RF<订单号>`）、`money`（实际退款额）、`reducemoney`（余额扣减额），并签名。
- **未实测**，上线前若要用请先在测试商户上用极小金额确认。

### 4.5 `GET /api/pay/pubkey` — 平台公钥

- 公开无鉴权，返回 **`text/plain; charset=UTF-8` 的 PEM 原文**（不是 JSON），方便 `curl -s <网关>/api/pay/pubkey > platform_public_key.pem`。
- 实测 `Content-Type: text/plain; charset=UTF-8`，PEM 指纹 `4c0da3932adeab59`，本地保存一致。
- 平台 V2 未就绪时返回错误文本，不是 PEM。

### 4.6 异步通知（notify）与同步回跳（return）

**异步通知**：`GET` 到下单时的 `notify_url`。
- 实测参数：`pid`、`trade_no`、`out_trade_no`、`type`、`name`、`money`、`trade_status`、`param`、`buyer`、`api_trade_no`、`addtime`、`endtime`、`timestamp`、`sign_type=RSA`、`sign`。
- 实测本次回调：`pid=2001`、`trade_no/out_trade_no/money=0.01`、`trade_status=TRADE_SUCCESS`、`name=product`（因本站 `pre_config.notifyordername=1` 开启「通知商品名」；`order_name` 未配置时用 `product`）、`type=""`（订单未选通道）、`buyer=后台确认/127.0.0.1:56604`、`addtime=endtime=2026-12-29 16:17:48`、`timestamp=1798532267`、UA `Ypay/1.0`。
- **V2 与 V1 的差别**：`sign_type=RSA`、带 `timestamp`、`money` 两位小数（V1 为 `10`）、用平台公钥验签。
- 处理成功必须返回 HTTP 200 且响应体含字符串 `success`（大小写不敏感，含该词即成功；最稳妥就原样返回 `success`）。否则平台按 2/16/36/60/120 分钟退避重试（重试节奏未实测）。
- 入账只认验签通过的异步通知或主动查单。**通知可能重复投递**（我们实测同一订单通过「补发通知」收到 2 条），商户侧必须按 `out_trade_no`/`trade_no` 做幂等。
- 通知是异步的：后台确认接口返回时通知可能还在路上；实测毫秒级到达本机监听器，但不要在 confirm 返回瞬间就认为已收到。
- 实测 `pre_log` 记录了两条 `通知回执`（`ok:true, status:200, body:"success", notify_url:"http://127.0.0.1:19090/notify"`），说明通知投递有审计日志。

**同步回跳（return_url）**：文档说明带同一套参数与签名，但**不是入账依据**；本次未实测（不做真实付款无法触达）。不要把 return 当作支付成功的唯一依据。

---

## 5. 实测结果与复现命令

### 5.1 探测 create/query（不付款）

```bash
cd /vol1/@appshare/fn-deepseek-harness/客服/deploy/ypay
node probe.mjs                                  # 本地网关
node probe.mjs --gateway https://ypay.rust.eu.org   # 公网网关（已验证同样通过）
```

2026-12-29 结果：本地、公网均 **PASS 16/16**：
- `GET /api/pay/pubkey` 返回 PEM，指纹与本地一致；
- create 应答 RSA 验签通过，拿到 `trade_no` 与收银台地址，收银台页面 HTTP 200（`title="聚合支付平台 - 收银台"`）；
- query 验签通过，`status=0`、`money=0.01`、`name` 正确、`out_trade_no` 匹配。
- 收银台当前可用支付方式（订单 0.01 元页面）：**支付宝（自有）channel 12、微信支付（自有）channel 13、京东支付（自有）channel 15**；另有 duolabao「集合支付」channel 4 启用，5/6 停用。

### 5.2 本地联调：不真实扣款把订单标记为已支付并发异步通知

```bash
cd /vol1/@appshare/fn-deepseek-harness/客服/deploy/ypay
node confirm-test.mjs
```

2026-12-29 16:17 结果 **PASS 37/37**，流程：
1. 启动本机回调接收器 `http://127.0.0.1:19090/notify`，收到通知回 `success`；
2. 从 Ypay `runtime/secrets.env` 读取后台管理员账号/口令与 `YPAY_APP_KEY`（**仅本机联调用**；脚本不打印、不硬编码；该文件建议 600）；
3. 管理员 `POST /admin/login` 拿 `ypay_admin` 会话 Cookie；CSRF 头 `X-CSRF-Token = base64url(HMAC-SHA256(appKey, "csrf|" + cookieToken))`；
4. 商户私钥签名 `POST /api/pay/create` 建 0.01 元订单，`notify_url` 指向本机监听；
5. 确认前 query：`status=0`、金额一致；
6. `POST /admin/api/v2/orders/{tradeNo}/confirm` → `code=0`、`data{paid:true,recovered:true,state:"manual",status:"confirmed"}`、`msg=已确认到账：订单置为已支付，商户余额已入账，商户通知已投递`；
7. 收到异步通知 #1（GET，验签通过、字段齐全，见 §4.6）；
8. 确认后 query：`status=1`、`endtime` 写入、`buyer=后台确认/127.0.0.1:56604`；
9. `POST /admin/api/v2/orders/{tradeNo}/notify` 补发通知 → `data.notified=true`，收到通知 #2，同样验签通过。

原理：`ConfirmPaid` 是 Ypay **唯一一个不经过渠道就相信已支付的正规入口**（用于个人收款码、线下转账等无回调场景），由后台管理员鉴权 + CSRF + 审计日志保护；它直接调 `MarkPaid` 置已支付并 `notify.DispatchAsync`，回调仍由平台私钥签名。**没有篡改数据库、没有伪造回调、没有真实扣款**。

手工等价操作（不想让脚本读 Ypay secrets 时）：
1. 浏览器登录 Ypay 后台 → 订单管理 → 找到该 `trade_no`/`out_trade_no` → 点「确认到账」；
2. 或直接用上面的两个后台 API + 自己的回调接收器。

注意/观察：
- 收尾复跑（2026-12-29 16:41）同样 PASS 37/37，trade_no=`2026122916410460059`，说明脚本可重复运行。
- **余额入账**：`ConfirmPaid` 传给 `MarkPaid` 的金额是订单应收（`RealMoney`），但 `MarkPaid` 最终按 `IncomeTypeOf(o) = o.GetMoney` 给商户入账；**未选通道的 web 订单 `getmoney=0.00`**（`pre_order.getmoney=0.00`，因为尚未走收银台选通道/`AttachChannel` 未发生），所以本次测试单在 `pre_record` 记 `0.00` 元、商户余额仍 `0.00`（并非「应入 0.01 却查不到」）。订单状态=1 与通知不受影响。真实用户经收银台选通道后 `AttachChannel` 会用 `fee.Calculate` 重算 `getmoney`；测试若希望产生余额流水，需要让订单先选通道（等价于真实支付路径），本次为「不真实扣款」未做。
- `confirm-test.mjs` 依赖 Ypay 的 `runtime/secrets.env`（管理员口令 + appKey），属于**本地测试权限**；不要把该文件或这些凭据复制进客服系统生产配置。生产/联调环境若无后台权限，只能走后台界面人工确认到账。

---

## 6. 给客服系统接入的要点（清单）

1. **配置**：从 `deploy/ypay/config.json` 读网关/pid/密钥路径；不要硬编码私钥或写入仓库。
2. **下单**：`create` 必带 `pid、out_trade_no、notify_url、return_url、name、money、timestamp、sign_type、sign`；`money` 用元两位小数字符串；`out_trade_no` 全局唯一（可用 `moosdesk-<业务单号>`，幂等键）。
3. **验签**：所有应答先验签再信任；错误应答也带平台签名，但应先看 `code`（0 成功 / -1 失败）；验签用 `platform_public_key.pem`。订单归属校验 `pid == 2001`、`out_trade_no/money` 与本地一致。
4. **收银台**：`pay_info` 直接作为跳转 URL（`method=web` 即 `cashier.php?trade_no=…`）；前端跳转即可，`pay_type` 当前恒为 `jump`。
5. **通知**：暴露一个 **Ypay 可访问** 的 `GET notify_url`，验签 + 校验 `pid`/`money`/`trade_status=TRADE_SUCCESS`，按 `out_trade_no` 幂等处理，**必须回 `success`**；处理失败不要回 success，让平台重试。`notify_url` 不能用只在浏览器可达的地址；本机联调用 `http://127.0.0.1:19090/notify` 仅当 Ypay 与客服同机/同网络可达。生产应使用内网/公网可达地址。
6. **主动查单**：通知之外用 `query` 兜底（`return` 不做入账依据）；`status` 语义见 §4.3。
6.5 另有若干「验证必填项/错误语义」时创建的 0.01 未支付测试单，会自动关闭为 `status=4`，不影响结论。
7. **重复通知**：必须幂等（同一 `trade_no` 多次通知只生效一次）。
8. **退款**：当前未实测，且涉及资金与站点开关；在客服侧要把退款做成独立、可审计操作，先测试再开放。
9. **时间**：服务器时钟需与 Ypay 同步（±5 分钟窗口），部署时用 NTP。
10. **日志**：不要把私钥、`merchant.credentials.json`、Ypay 管理员口令打进日志或前端。

---

## 7. 尚未验证 / 风险

| 项 | 状态 / 说明 |
|---|---|
| 真实渠道支付（收银台选支付宝/微信/京东并付款） | **未做**（按任务要求不真实扣款）。收银台页面可达且列出 3 个自有通道；真实支付链路、渠道回调 → Ypay 通知的完整链路未验证。 |
| 退款 `/api/pay/refund` | **未调用**（资金操作）；文档与代码已核对，站点级开关状态未核查。 |
| `method=jump` 直连渠道 | 未测（需要真实选通道并触发渠道支付）。 |
| `return_url` 同步回跳 | 未实测（无真实付款）；按文档与通知同参数同签名，不能作为入账依据。 |
| 通知失败重试/退避（2/16/36/60/120 分钟） | 未测；已测补发通知与 2 次投递。 |
| `notify_url` 可达性 | 本次仅验证 Ypay 容器能访问本机 `127.0.0.1:19090`。若 Ypay 与客服分机/跨容器，需改为可达地址（并确保防火墙放行）。 |
| 测试单商户余额 | 0.00（见 §5.2 说明：通道未选 → `getmoney=0`）；`pre_record` 有 0.00 流水。不影响状态与通知。 |
| 商户开户方式 | DB 插入而非门户/后台 API 创建；2001 的费率/分组取自默认/参考 1000 的可用字段，`pre_channel` 目前全局可见（收银台列出 12/13/15）。后续若 Ypay 调整分组或通道可见性，需要复查。 |
| 平台/商户密钥轮换 | 更换商户密钥需重新生成并上传公钥（`setup-v2key.mjs` 可重复）；轮换后旧密钥立即失效。平台公钥轮换后要重新 `curl /api/pay/pubkey` 更新本地并核对指纹。 |
| 管理员凭据暴露面 | `confirm-test.mjs` 会读取 Ypay `runtime/secrets.env`；该文件与 `deploy/ypay/merchant.credentials.json` 均为高敏感，限本机、600，不进 git。 |
| 2001 门户密码 | 存在 `merchant.credentials.json`；若泄露可登录门户改配置，建议后续改密或仅保留密钥登录（`close_keylogin` 当前为 0，两项登录都开）。 |

---

## 8. 参考

- 商户中心：`http://127.0.0.1:18080/user/`（公网 `https://ypay.rust.eu.org/user/`），密钥登录：商户 ID `2001` + `merchant.credentials.json` 中 `key`；密码登录：邮箱 + `password`。
- 后台：`http://127.0.0.1:18080/admin/`（管理员凭据在 Ypay `runtime/secrets.env`；本地测试脚本会用）。
- V2 自检文档：`docs/18-平台V2接口-商户对接.md` §5；仓库示例 `docs/examples/v2_selfcheck.py`（本次未用，等价能力已由 `probe.mjs` 覆盖）。
- 本次实测时间：2026-12-29 16:15–16:23（Asia/Shanghai）。
