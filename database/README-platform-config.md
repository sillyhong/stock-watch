# 平台配置与管理接口

`platform_config` 保存报告平台等配置项；通用管理接口不会返回敏感配置值。东方财富采集的非敏感数值配置通过独立的管理员接口读取。

生产数据库和凭证保存在 `config/.env.production.local`，开发环境使用 `config/.env.development.local`。目录不纳入 Git，已有进程环境变量优先。请将配置文件权限设为 600，修改后重启服务。

数据库配置需要 `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_DATABASE`、`MYSQL_USER` 和 `MYSQL_PASSWORD`。股票提醒、主涨段和报告日报使用 `STOCK_SMTP_SERVICE`、`STOCK_SMTP_USER`、`STOCK_SMTP_PASSWORD`、`STOCK_SENDER_EMAIL`、`STOCK_RECIPIENT_EMAIL`。Reuters 使用对应的 `REUTERS_SMTP_SERVICE`、`REUTERS_SMTP_USER`、`REUTERS_SMTP_PASSWORD`、`REUTERS_SENDER_EMAIL`、`REUTERS_RECIPIENT_EMAIL`。发送时缺少任一配置会报错，不会回退到写死的地址。不要将 SMTP 授权码提交到仓库。历史提交可能仍含旧凭证，应到邮箱服务商轮换授权码，并更新服务器配置。

## 保护配置接口

配置接口的 GET 和 PUT 都要求 `Authorization: Bearer <STOCK_ADMIN_TOKEN>`。将 `STOCK_ADMIN_TOKEN` 设置为至少 32 位的随机值；未配置或长度不足时接口返回 503，缺少或错误的令牌返回 401。请通过安全渠道保存令牌，勿放入浏览器代码或 URL。

`PUT /stock/api/platform-config` 使用 JSON 请求体 `{"platform":"baogao","key":"BAOGAO_AI_AUTHORIZATION","value":"Bearer <报告平台令牌>"}`；`GET` 使用相同的 `platform` 和 `key` 查询参数，仅返回元数据。报告任务每次调用前读取数据库，更新后无需重启。

可在目标数据库执行 `database/platform_config.sql` 创建配置表；该脚本不覆盖现有表。报告平台令牌失效后需要重新取得并更新，原有每日调用额度仍生效。

配置模板为 [`config/.env.example`](../config/.env.example)。复制为所需环境的 `.env.development.local` 或 `.env.production.local`，填写真实值后设置为仅所有者可读写（`chmod 600`）；生产配置部署在服务器项目的 `config/` 下，重启服务后生效。邮件服务类型由 `*_SMTP_SERVICE` 指定，使用 Nodemailer 支持的服务名称。

## 东方财富采集全局配置

`/stock` 首页的“全局配置”右侧抽屉保存 Chrome 空闲时间、页面并发、排队超时和股票批次大小。四项以一条 JSON 记录保存在 `platform_config`（platform 为 `stock_watch`，config_key 为 `eastmoney_collection`）。独立的 `/stock/api/eastmoney-settings` GET/PUT 使用相同的管理令牌鉴权，读取时仅返回这四项非敏感数值；通用平台配置接口仍不返回敏感值。保存后不需要重启；参数范围及生效时机见项目 README。`EASTMONEY_BROWSER_PATH` 仍可放在环境文件中，其余四项不再从环境变量读取。
