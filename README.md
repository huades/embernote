# 烬信 · EmberNote

[部署到 Workers](#部署到-workers) · [已有静态站点](#已有静态站点) · [使用方法](#使用方法) · [本地运行](#本地运行) · [Pages 兼容部署](#pages-兼容部署) · [English](#english)

烬信让你通过一条加密链接分享文字、图片和文件，无需注册。默认 **1 天内可领取 1 次，解密后可阅读 10 秒**。[阅读框底部的引线](./docs/fuse.webp)燃尽时，本页清除正文和附件，并播放[焚烧动画](./docs/artwork.md)。

**推荐使用 Cloudflare Workers。** 连接 GitHub 后，Cloudflare 会一起部署网页、读写接口和密信存储。以后每次推送或合并到 `main` 都会触发生产部署。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huades/embernote)

[上方按钮](https://developers.cloudflare.com/workers/platform/deploy-buttons/)适合首次安装，会在你的 Git 账号下创建仓库副本。**已有仓库的维护者请直接连接原仓库**，这样原仓库的更新才能触发部署。

![烬信桌面端撰写密信页面 / EmberNote desktop preview](./docs/preview.webp)

## 部署到 Workers

以下操作均在 [Cloudflare Dashboard](https://dash.cloudflare.com/) 网页端完成。准备好 GitHub 和 Cloudflare 账号即可，无需在本机安装部署工具。

1. 打开 **Workers & Pages → Create application → GitHub**。授权 Cloudflare 访问目标仓库，选择 [`huades/embernote`](https://github.com/huades/embernote) 或自己的副本。已有同名 Worker 请直接看[已有静态站点](#已有静态站点)。
2. 按下表核对[构建设置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)，点击 **Save and Deploy**。表中的命令由 Cloudflare 执行，云端会自动安装项目锁定版本的部署工具。
3. 在 **Settings → Build → Branch control** 确认[生产分支](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)为 `main`。此后每次更新可在 **Deployments → View build history** 查看日志，核对成功构建的提交编号与 GitHub `main` 最新提交一致，并确认对应版本已成为 **Active Deployment**。

| Workers Dashboard 字段 | 填写内容 / Value |
| --- | --- |
| Worker name | `embernote`，与 [wrangler.jsonc](./wrangler.jsonc) 中的 `name` 一致 |
| Production branch | `main` |
| Root directory | 仓库根目录，保留默认值 / Repository root |
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |
| Output directory | 无需填写 / Leave unset |

[项目配置](./wrangler.jsonc)指定 `public/` 存放网页，[cloudflare/worker.mjs](./cloudflare/worker.mjs) 处理 `/api/*`。部署时自动建立 `NOTES` 绑定，每封信由独立的 [Durable Object](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) 保存密文和剩余次数，底层使用 SQLite。附件也使用 `NOTES`，无需创建 D1、填写数据库 ID 或 D1 令牌，也无需手动添加绑定。

### 已有静态站点

遇到「**无法向仅包含静态资源的 Worker 添加绑定**」时，当前版本只发布了网页。可以保留现有 Worker 和域名，在原项目切换到完整部署。

1. 打开该 Worker 的 **Settings → Build**。若尚未连接 GitHub，点击 **Connect**。确认连接的 `main` 分支已包含根目录的 `wrangler.jsonc` 和 `cloudflare/worker.mjs`，且 Worker 名称与配置一致。
2. 将根目录从 `public` 改回仓库根目录。按上表填写两个命令，移除旧的 `--assets` 参数及其他静态目录覆盖设置，保存更改。
3. 在构建历史中重新构建包含上述文件的最新提交。若旧记录对应较早的代码，请等新版推送到 `main` 后检查新构建。无需在静态版本的绑定页面操作。

### 验证部署

1. 在项目提供的 `*.workers.dev` 地址后加上 `/api/config`。未开启人机验证时应显示 `{"siteKey":""}`，开启后则显示公开的站点密钥。若返回首页或 404，请检查生产版本是否包含接口代码。
2. 回到首页，写一句测试文字，添加一张小图，用默认设置生成链接。在新标签页确认阅读，点开图片，检查 10 秒后预览和正文是否一起消失。再次打开**原始完整链接**并确认阅读，应提示密信已失效。

## 使用方法

1. 在「撰写密信」里输入文字，点击「图片」或「文件」添加附件，也可直接粘贴截图或拖入文件。支持只发文字、只发附件或两者一起发。
2. 选择预设值，或点「自定义…」，输入整数、选好单位再点「确定」。密码保护默认关闭，开启后请通过其他渠道单独告知收信人密码。
3. 点击「生成密信链接」→「复制链接」，私下发送完整地址。新链接的 `#` 后只有 **22 个字符**，请完整保留。升级后，同一站点和存储上仍有效的旧版 `#编号.密钥` 链接可以继续使用。
4. 收信人点击「确认阅读」，按提示输入密码。密码输错时请在**当前页面**重试，刷新或关闭页面会丢失本次领取的密文。
5. 点击图片可放大预览，点击附件旁的下载图标可保存文件。**预览不会暂停倒计时。** 点击「立即焚毁本页」可提前清除本次内容，其他剩余次数在到期前仍可使用。

| 设置 | 默认值 | 自定义范围 | 生效方式 |
| --- | --- | --- | --- |
| 有效期 | 1 天 | 1 分钟至 30 天，可选分钟、小时或天 | 从生成链接开始，到期后停止领取 |
| 阅读次数 | 1 次 | 1–100 次 | 所有拿到同一链接的人共享次数 |
| 焚毁倒计时 | 10 秒 | 1–3600 秒，可选秒或分钟 | 解密后开始，控制本次显示时长 |

每封最多 **8 个附件，合计 5 MiB**（5,242,880 字节）。编辑框最多 5000 个 UTF-16 代码单元（部分表情占两个），正文最多 16 KiB 的 UTF-8 数据。支持预览浏览器能解码的 JPEG、PNG、GIF、WebP、AVIF 和 BMP 图片。其他文件仅提供下载。

> **打开确认页不扣次数，领取密文才扣次数。** 服务端发放最后一份密文时同时删除记录。此后即使断网或密码输错，本次机会也已用掉。建议给较大的附件留足下载时间。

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

## Pages 兼容部署

已有 Cloudflare Pages 项目可以继续使用 Pages Functions 和 D1 数据库。**Workers 与 Pages 的存储独立，切换时不会迁移密信。** 如需保留旧链接，请让原站点和原数据库继续服务到旧链接全部过期。

1. 在 Dashboard 的 **D1 SQL Database → Create database** 新建空库，例如 `embernote-db`。升级时复用原有 `DB` 即可，首次读写会自动创建所需的表和索引，[schema.sql](./schema.sql) 仅供核对。附件与正文一起加密存储，Workers 和 Pages 均无需新增绑定。
2. 新建项目时进入 **Workers & Pages → Create application → Continue to Pages → Import an existing Git repository**，连接 GitHub，点击 **Begin setup**。[Pages 构建设置](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)使用生产分支 `main`、框架 `None`、Build command `exit 0`、Build output directory `public`、默认仓库根目录。选择 **Save and Deploy**，保留根目录的 `functions/`。
3. 进入项目的 **Production → Settings → Bindings → Add → D1 database**，将[绑定名](https://developers.cloudflare.com/pages/functions/bindings/#d1-databases)填为 `DB`，选中数据库并保存。在 **Deployments** 对最新生产部署选择 **Retry deployment**。预览环境建议使用独立测试库。
4. 在 **Settings → Build → Branch control** 选择 `main` 并勾选 [Enable automatic production branch deployments](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)。推送或合并后，在 **Deployments** 核对 **Production** 记录为 **Success**，提交编号与 GitHub 一致。用 `*.pages.dev` 地址执行[相同验证](#验证部署)。

## 可选设置

- **自定义域名**可以在 [Workers](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) 的 **Settings → Domains & Routes → Add → Custom Domain** 或 [Pages](https://developers.cloudflare.com/pages/configuration/custom-domains/) 的 **Custom domains → Set up a custom domain** 添加，按提示完成域名验证后使用 HTTPS 访问。
- 如需**减少自动批量创建**，在 [Turnstile → Add widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) 添加实际使用的主机名，选择 **Managed**。在项目运行时的 **Settings → Variables and Secrets** 中，添加文本变量 `TURNSTILE_SITE_KEY` 和加密密钥 `TURNSTILE_SECRET_KEY`，分别填入站点密钥和私密密钥。保存并重新部署。默认两项均留空，仅配置一项会阻止创建密信。

## 隐私与常见问题

- **谁能读信？** 未设置密码时，拿到完整链接的人都能在有效期和剩余次数内领取。新链接的 [`#` 片段](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)含有随机生成的秘密值，浏览器用它分别生成密信编号和加密密钥。开启密码保护后，解密还需要密码。
- **为什么不使用 6 位跳转短码？** 要让短码直接跳转到完整密信链接，跳转服务就需要掌握包含密钥的地址。烬信把 16 字节的随机值编码成 22 个字符，收件人可直接打开链接，无需把完整地址交给短链服务。
- **服务器能看到什么？** 浏览器用 AES-256-GCM 将正文、附件、文件名和文件类型一起加密。密信接口收到密文、编号和必要参数，可见密文大小、领取次数和时间设置。应用不会把完整链接、解密密钥或密码发给接口。请使用可信站点。
- **焚毁能清除哪些内容？** 本页会关闭图片预览，移除正文、附件和下载链接。收信人已保存的文件、截图和其他副本会保留在其设备上。请谨慎打开陌生附件。
- **到期如何清理？** 两种部署都会在领取时检查有效期，过期立即拒绝领取。Workers 用[定时任务](https://developers.cloudflare.com/durable-objects/api/alarms/)清理到期密信。Pages 在尝试领取过期密信时清理该条记录，并在创建密信时分批清理过期记录。[Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) 和 [D1](https://developers.cloudflare.com/d1/reference/time-travel/) 的恢复历史可能保留旧密文。
- **无法生成链接？** 依次核对 `/api/config`、生产部署的提交编号、存储绑定（Workers 为 `NOTES`，Pages 为 `DB`）和 Turnstile 的两项设置。直接打开 `index.html` 或只发布 `public/` 会缺少接口。
- **收信人无法打开？** 检查完整链接是否包含 `#` 片段，有无过期或用完次数。丢失链接密钥或密码后，应用无法恢复正文。

---

## English

EmberNote shares encrypted text, images and files without accounts. By default, a link allows **one view within one day**. After decryption, a [10-second fuse](./docs/fuse.webp) counts down before the page clears the note and attachments.

### Send and read

1. Enter text, choose **Image** or **File**, paste a screenshot, or drag files into the editor. Files can be sent without text. Each note supports **up to 8 files totaling 5 MiB** (5,242,880 bytes). The editor allows 5,000 UTF-16 code units and the text limit is 16 KiB in UTF-8.
2. Choose a preset or **Custom** and enter a whole number. Set an expiration of 1 minute to 30 days (minutes, hours or days), a shared limit of 1–100 views, and a burn timer of 1–3,600 seconds (seconds or minutes). Password protection is off by default.
3. Choose **Create secret link → Copy link**. Share it privately, including all 22 characters after `#`. Send any password separately. Unexpired legacy `#id.key` links remain usable on the original site with the same storage and views left.
4. Loading the confirmation page costs no views. **Open note** claims the ciphertext. The server deducts one view and deletes the record on the last claim, even if the response is lost or decryption fails. Retry a wrong password **on the same page**.
5. Click an image to enlarge it or use the download icon to save a file. Preview supports JPEG, PNG, GIF, WebP, AVIF and BMP where the browser can decode them. Other files are download-only. **Previewing does not pause the timer.** Use **Burn this copy now** to clear the current page early. Remaining views stay valid until expiry.

### Run locally

Install [Node.js](https://nodejs.org/) 24+ with npm. Download and extract the repository from **Code → Download ZIP**. Open a terminal in the directory containing `package.json` and run `npm start`. No extra packages or cloud credentials are required.

Visit [http://127.0.0.1:8788](http://127.0.0.1:8788) on the same computer. Restarting clears the in-memory SQLite database. Press `Ctrl+C` to stop. Run `npm test`, `npm run check` and `npm run build` from the same directory. The build validates existing static files.

### Deploy to Cloudflare Workers

Use the [Cloudflare dashboard](https://dash.cloudflare.com/). The [Deploy to Cloudflare button](https://deploy.workers.cloudflare.com/?url=https://github.com/huades/embernote) creates a new copy in your Git account. If you already maintain the repository, **connect it directly** so its updates trigger builds.

1. Go to **Workers & Pages → Create application → GitHub**. Authorize access to `huades/embernote` or your copy. For an existing Worker use **Settings → Build → Connect** if needed.
2. Set the Worker name to `embernote`, matching [wrangler.jsonc](./wrangler.jsonc). Keep the repository root, use `npm run build` for **Build command** and `npm run deploy` for **Deploy command**, and leave the output directory unset. Choose **Save and Deploy**. Cloudflare installs the pinned deployment tool and provisions the `NOTES` binding. Each note uses a SQLite-backed Durable Object. No D1 database, ID, token or manual binding is required.
3. Under **Settings → Build → Branch control**, select `main` as the production branch. Pushes and merges trigger [automatic deployments](https://developers.cloudflare.com/workers/ci-cd/builds/). Under **Deployments → View build history**, match the successful build to the latest GitHub commit and verify the active deployment.
4. **If your current Worker is assets-only**, keep the Worker and domain. In **Settings → Build**, restore the repository root, replace the old commands with the settings above and remove any `--assets` override. Rebuild a commit containing both `wrangler.jsonc` and `cloudflare/worker.mjs`. The latter handles `/api/*`.
5. Visit `/api/config` on the assigned `*.workers.dev` domain. Expect `{"siteKey":""}` unless Turnstile is enabled. HTML or a 404 suggests a missing API. Create a note with a small image using the defaults. Open it in another tab and enlarge the image. After 10 seconds both the preview and text should disappear. Reopen the original link and confirm again. The second claim should fail.

### Optional Pages deployment

Pages Functions and D1 use separate storage. Switching platforms does not migrate notes. Keep the old site and database available until outstanding links expire.

1. Create an empty **D1 SQL Database** or reuse the existing `DB` binding. The app initializes the required tables and indexes on first use. Attachments use the same encrypted storage as the note. Neither Workers nor Pages needs additional bindings.
2. Go to **Workers & Pages → Create application → Continue to Pages → Import an existing Git repository**. Choose GitHub, **Begin setup**, branch `main`, preset `None`, build command `exit 0`, output `public` and the repository root. Select **Save and Deploy**.
3. In production **Settings → Bindings → Add → D1 database**, bind the database as `DB`. Save and select **Retry deployment** under **Deployments**.
4. Under **Settings → Build → Branch control**, select `main` and **Enable automatic production branch deployments**. Check that the successful production deployment matches the latest commit. Repeat the API and note checks on `*.pages.dev`.

### Options and privacy

- For a custom domain, use **Settings → Domains & Routes → Add → Custom Domain** on Workers or **Custom domains → Set up a custom domain** on Pages.
- To deter automated creation, add a [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) for your hostnames. Under runtime **Settings → Variables and Secrets**, add `TURNSTILE_SITE_KEY` as text and `TURNSTILE_SECRET_KEY` as a secret. Save and redeploy. Leave both unset to disable Turnstile. If creation fails, check both settings and the storage binding.
- The browser derives a lookup ID and a separate encryption key from the random link fragment. Password-protected notes also require the password to decrypt. The browser encrypts the text, files, names and types together with AES-256-GCM. The API sees the note ID, ciphertext size, view limit and timing settings. It never needs the full link, decryption key or password. Use a trusted deployment and protect the link. Lost keys and passwords cannot be recovered.
- Burning closes the preview and clears text, attachments and download links from this page. Downloads, screenshots and saved copies stay on the recipient’s device. Treat unfamiliar files with caution.
- A six-character redirect would give the redirect service the complete link, including the secret. EmberNote encodes 16 random bytes in 22 characters so recipients can open a note directly without sharing the link with a shortener.
- Expiration immediately blocks new claims. Workers schedules a cleanup alarm per note. Pages deletes expired notes on attempted access and during subsequent writes. Both platforms may retain earlier ciphertext in recovery history.
