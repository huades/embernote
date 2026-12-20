# 烬信 · EmberNote

[使用方法](#使用方法) · [本地运行](#本地运行) · [部署到 Cloudflare Pages](#部署到-cloudflare-pages) · [English](#english)

烬信是一款无需注册的加密短笺工具。发送者分享链接，收信人确认后才领取密信。默认只能领取一次，阅读倒计时结束后，页面用[焚烧动画](./docs/artwork.md)清除正文。

**Cloudflare Pages 自动部署**　首次在网页端连接 GitHub 仓库并绑定一个空的 D1 数据库，应用会自动建表。此后推送到 `main` 即可触发生产部署。

![烬信桌面端撰写密信页面 / EmberNote desktop preview](./docs/preview.webp)

## 使用方法

1. 在「撰写密信」中输入纯文本，按需调整下表中的选项。编辑框上限为 **5000** 个 UTF-16 代码单元（部分表情占两个），接口接受最多 16 KiB 的 UTF-8 正文。
2. 点击「生成密信链接」，复制并私下发送完整链接。若设置了密码，建议换一个渠道告知收信人。
3. 收信人打开链接，点击「确认阅读」，按提示输入密码。密码输错时请在**当前页面**重试，刷新或关闭页面会丢失已领取的密文。

| 设置 | 可选值 | 生效时间 |
| --- | --- | --- |
| 链接有效期 | 10 分钟、1 小时、1 天、7 天 | 从生成链接开始，到期后无法再次领取 |
| 领取次数 | 1 次（默认）、3 次、5 次 | 同一链接的所有人共享次数 |
| 阅读倒计时 | 10 秒、30 秒、1 分钟、5 分钟 | 正文显示后开始，控制当前页面的显示时长 |

> **确认阅读会消耗一次机会。** 服务端在发放密文时扣减次数，最后一次发放时同时删除数据库记录。即使网络中断或密码输错，该次机会也可能已经用掉。仅访问链接的确认页不会扣减。

## 本地运行

安装 [Node.js](https://nodejs.org/) 24 或更高版本（含 npm）。从 GitHub 的 **Code → Download ZIP** 下载并解压，在含 `package.json` 的项目根目录打开终端。无需安装第三方依赖或填写云端配置。

```sh
npm start
```

打开 [http://127.0.0.1:8788](http://127.0.0.1:8788)，写一封测试密信。此地址仅限本机，重启服务会清空内存中的 SQLite 数据库。在终端按 `Ctrl+C` 停止。

可在同一目录分别运行以下检查。`build` 仅校验现有静态文件，无需生成发布目录。

```sh
npm test
npm run check
npm run build
```

## 部署到 Cloudflare Pages

准备一个 Cloudflare 账号和一个你有权连接的 GitHub 仓库。可以在 GitHub 上将本项目 **Fork** 到自己的账号。以下配置均在 [Cloudflare Dashboard](https://dash.cloudflare.com/) 网页端完成。

### 1. 创建数据库

进入 Cloudflare 的托管数据库服务 [D1 SQL Database](https://developers.cloudflare.com/d1/get-started/)，点击 **Create database**，取名如 `embernote-db`。保留空库即可。应用会在首次写入或领取密信时自动创建 `notes` 表和过期时间索引。[schema.sql](./schema.sql) 供核对表结构，无需手动运行。

### 2. 连接 GitHub

进入 **Workers & Pages → Create application**，在页面底部选择 **Continue to Pages** 或 **Get started**。点击 **Import an existing Git repository**，授权 GitHub 访问目标仓库，选中仓库后点击 **Begin setup**。按 [Pages 静态站点指南](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/) 填写并选择 **Save and Deploy**。

| Dashboard 字段 | 填写内容 / Value |
| --- | --- |
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `exit 0` |
| Build output directory | `public` |
| Root directory | 留空，使用仓库根目录 / Leave at repository root |

`public/` 存放网页、浏览器加密代码和焚烧效果。根目录的 `functions/` 提供读写接口。首次部署后还需完成数据库绑定，才能创建密信。

### 3. 绑定 D1 并重新部署

打开 Pages 项目，选择 **Production** 环境，进入 **Settings → Bindings → Add → D1 database**。将 **Variable name** 填为 `DB`（大写），选择刚才的数据库并保存。[绑定](https://developers.cloudflare.com/pages/functions/bindings/#d1-databases)让接口能访问指定数据库。如需预览环境，建议为 **Preview** 单独初始化并绑定另一个测试库。

返回 **Deployments**，打开最新生产部署的菜单，选择 **Retry deployment** 使配置生效。首次接入后，进入 **Settings → Build → Branch control**，确认生产分支为 `main`，勾选 **Enable automatic production branch deployments** 并保存。详见 [Pages 分支控制](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)。

此后，推送或合并到 `main` 会触发[自动部署](https://developers.cloudflare.com/pages/get-started/git-integration/)。在 **Deployments** 中找到对应的 **Production** 记录，核对提交短哈希（提交编号的前几位）与 GitHub 的 `main` 最新提交一致，确认状态为 **Success** 后访问站点。构建失败时打开该记录查看日志。

### 4. 验证与可选设置

打开项目显示的 `*.pages.dev` 地址，创建一封限领一次、显示 10 秒的测试密信。在新标签页确认阅读，等待正文消失。再次打开**原始完整链接**并确认阅读，应提示密信已失效。

- 如需**自定义域名**，在项目的 **Custom domains → Set up a custom domain** 输入域名，按提示确认 [DNS 域名解析记录](https://developers.cloudflare.com/pages/configuration/custom-domains/)，待域名生效后用 HTTPS 访问。
- 如需**减少自动批量创建**，在 [Turnstile → Add widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) 添加实际使用的主机名，选择 **Managed**。回到 Pages 项目 **Settings → Variables and Secrets**，把站点密钥写入文本变量 `TURNSTILE_SITE_KEY`，把私密密钥写入 `TURNSTILE_SECRET_KEY` 并选择 **Encrypt**。保存后重新部署。默认两项均留空，仅配置一项会阻止创建密信。

## 隐私与常见问题

- **谁能读信？** 浏览器使用 AES-256-GCM 加密，随机密钥放在链接的 [`#` 片段](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)中。应用只上传密文和必要参数。若设置密码，浏览器结合链接密钥和密码派生加密密钥。请信任部署方后再使用，并保护好完整链接。收信人仍可复制、截图或保存内容。
- **到期就物理擦除吗？** 到期后接口立即拒绝领取。尝试领取过期密信会清除该条记录，每次创建还会清理最多 100 条过期记录。历史密文可能保留在 [D1 恢复记录](https://developers.cloudflare.com/d1/reference/time-travel/)中。
- **能打开首页却无法生成链接？** 检查 `DB` 绑定、`notes` 表、Turnstile 配置及最新部署状态。直接双击 `index.html` 或只上传 `public/` 会缺少服务端接口。
- **收信人无法打开？** 检查链接是否包含完整的 `#` 片段，有无过期或用完次数。丢失链接密钥或密码后，应用无法恢复正文。

---

## English

EmberNote shares encrypted text without accounts. Opening a link displays a confirmation page. Confirming claims the ciphertext, and a countdown clears the displayed message with a burn animation.

### Send and read

1. Enter your note (up to 5,000 UTF-16 code units in the editor, 16 KiB of UTF-8 text in the API). Choose a link lifetime (10 minutes, 1 hour, 1 day or 7 days), a shared claim limit (1 by default, 3 or 5), and a reading timer (10, 30, 60 or 300 seconds).
2. Generate the link and send it privately, including everything after `#`. If you set a password, share it separately.
3. Confirm to read. The server deducts a claim and deletes the record on the last claim, even if the response is lost or decryption fails. Retry a wrong password **on the same page**. The timer starts when the message appears.

### Run locally

Install [Node.js](https://nodejs.org/) 24+ with npm. Download and extract the repository from **Code → Download ZIP**. Open a terminal in the directory containing `package.json` and run `npm start`. No extra packages or cloud credentials are required.

Visit [http://127.0.0.1:8788](http://127.0.0.1:8788) on the same computer. Restarting clears the in-memory SQLite database. Press `Ctrl+C` to stop. Run `npm test`, `npm run check` and `npm run build` from the same directory. The build validates existing static files.

### Deploy through the Cloudflare dashboard

Use a GitHub repository you can authorize, such as your own fork. Sign in to the [Cloudflare dashboard](https://dash.cloudflare.com/).

1. In **D1 SQL Database**, create an empty database such as `embernote-db`. The app automatically creates the table and index on first use. [schema.sql](./schema.sql) documents the schema.
2. Go to **Workers & Pages → Create application → Continue to Pages → Import an existing Git repository**. Authorize GitHub, select the repository and choose **Begin setup**. Use branch `main`, preset `None`, build command `exit 0`, output `public` and the default repository root. Choose **Save and Deploy**. Keep `functions/` alongside `public/` to serve the API.
3. In the Pages project’s **Production** settings, select **Bindings → Add → D1 database**. Name the binding `DB` and select your database. Save, then choose **Retry deployment** on the latest production deployment under **Deployments**. Use a separate database for previews. By default, later pushes to `main` redeploy automatically.
4. Under **Settings → Build → Branch control**, check that `main` is the production branch and **Enable automatic production branch deployments** is selected. Save changes. After a push or merge to `main`, open **Deployments**. Check that the successful **Production** deployment matches the latest GitHub commit ID. Open the build log if deployment fails.
5. Visit your `*.pages.dev` address, create a single-use note with a 10-second timer, then read it in a new tab. Once it disappears, reopen the original link and confirm again. The second attempt should fail.

**Optional settings.** For a domain, use **Custom domains → Set up a custom domain** and follow the DNS instructions. To deter automated creation, add a [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) for your hostnames. Under **Settings → Variables and Secrets**, add `TURNSTILE_SITE_KEY` as text and `TURNSTILE_SECRET_KEY` as an encrypted secret. Save and redeploy. Leave both unset to disable Turnstile.

### Privacy and troubleshooting

- The browser encrypts the text with AES-256-GCM. The app keeps the key in the URL fragment and sends ciphertext and metadata to the API. Password-protected notes also require the password. Trust the site operator and protect the full link. Recipients can still save or screenshot the message.
- Expiration blocks new claims immediately. An attempt to claim an expired note removes it. Each new note also clears up to 100 expired records. [D1 recovery history](https://developers.cloudflare.com/d1/reference/time-travel/) may retain earlier ciphertext.
- If creation fails, check the `DB` binding, `notes` table, both Turnstile settings and the latest deployment. Serving only static files omits the API. If reading fails, check the full `#` fragment, expiration and remaining claims. Lost keys or passwords cannot be recovered.
