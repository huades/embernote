<h1 align="center"><img src="./public/flame.svg" width="23" alt=""> 烬信 EmberNote</h1>

<p align="center">
  加密分享文字、图片和文件，阅后即焚。<br>
  <sub>Encrypted notes and files. No account required.</sub>
</p>

<p align="center">
  <a href="#收发密信">收发密信</a> ·
  <a href="#部署到-cloudflare">部署</a> ·
  <a href="#本地运行">本地运行</a> ·
  <a href="#english">English</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./docs/preview.webp">
    <img src="./docs/demo.webp" width="100%" alt="烬信实录，从撰写带附件的密信到确认阅读、引线燃尽和密信焚毁">
  </picture>
  <br>
  <sub>演示 5 秒，默认 10 秒 · <a href="./docs/preview.webp">深色</a> · <a href="./docs/light.webp">浅色与时长提醒</a> · <a href="./docs/fuse.webp">阅读与焚毁</a></sub>
</p>

## 收发密信

1. **写信**　在正文框下方点「图片」或「文件」添加附件，也可粘贴截图或拖入文件。可以只发附件，每封最多 **8 个，合计 5 MiB**。长文和附件会触发本地时长估算，是否延长由你决定。
2. **发送**　可设置或生成随机密码。点击「生成密信链接」，等待加密、上传和保存确认。只分享**收件链接或二维码**，保留 `#` 后的 22 个字符。密码通过其他渠道发送。
3. **管理**　离开前单独保存**管理链接**。点击「刷新状态」查看已领取和剩余次数，或点击「立即销毁」并确认。管理链接不能阅读正文，请勿转发。
4. **阅读**　点击「确认阅读」，解密后引线开始燃烧。双指缩放、左右切图和切到后台都不会暂停计时。默认在切到后台时遮住正文和图片，拆封前可以关闭。

| 设置 | 默认 | 自定义范围 |
| --- | --- | --- |
| 有效期 | **1 天** | 1 分钟–30 天 |
| 阅读次数 | **1 次** | 1–100 次 |
| 倒计时 | **10 秒** | 1–3600 秒 |

> **打开链接不扣次数。** 领取密文时扣一次，输错密码可在当前页重试。最后一次领取后服务器删除记录。已领取不代表对方已读。销毁无法收回已领取的副本、下载或截图。

顶部可切换中文或英文，外观可选深色、浅色或跟随系统。手机支持系统分享时会显示「分享」按钮，也可直接复制链接。

## 部署到 Cloudflare

推荐 **Workers**。文字和附件共用自动配置的 `NOTES`，限流规则随仓库部署，无需手动绑定数据库或填写环境变量。原站升级保留存储即可，旧链接继续可用。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huades/embernote)

[部署按钮](https://developers.cloudflare.com/workers/platform/deploy-buttons/)会在你的 GitHub 账号下创建副本。要跟随已有仓库更新，请直接连接该仓库。

1. 打开 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages → Create application → GitHub**，授权并选择仓库。
2. 核对下表的[构建设置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)，点击 **Save and Deploy**。命令由 Cloudflare 执行。
3. 在 **Settings → Build → Branch control** 确认生产分支为 `main`。推送或合并到该分支会[自动部署](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)，可在 **Deployments** 核对提交。

| Workers 设置 | 填写内容 |
| --- | --- |
| Worker name | `embernote` |
| Production branch | `main` |
| Root directory | 仓库根目录 |
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |
| Output directory | 留空 |

**验证部署**　访问 `*.workers.dev` 站点的 `/api/config`，默认应返回 `{"siteKey":""}`。发一封可领取 3 次的带图密信，在新标签页领取。默认 10 秒后内容应清空。在发件页刷新应剩 2 次，确认销毁后再次领取应提示失效。

<details>
<summary><strong>使用 Pages 和 D1</strong></summary>

1. 在 Dashboard 的 **D1 SQL Database → Create database** 新建数据库。已有项目可复用原来的 `DB`。
2. 进入 **Workers & Pages → Create application → Continue to Pages → Import an existing Git repository**。授权并选择仓库，点击 **Begin setup**。使用仓库根目录、分支 `main`、框架 `None`、Build command `exit 0`、Build output directory `public`，点击 **Save and Deploy**。
3. 在生产环境的 **Settings → Bindings → Add → D1 database** [绑定数据库](https://developers.cloudflare.com/pages/functions/bindings/#d1-databases)，名称填 `DB`。保存后选择 **Deployments → Retry deployment**。首次读写自动建表，附件无需额外绑定。
4. 在 **Settings → Build → Branch control** 选择 `main`，勾选 [Enable automatic production branch deployments](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)。用 `*.pages.dev` 地址按上文验证。

Workers 和 Pages 各自保存数据。切换平台时请保留原站点和存储，直到旧链接全部到期。

</details>

<details>
<summary><strong>域名、人机验证与排错</strong></summary>

- **域名**　Workers 在 **Settings → Domains & Routes → Add → Custom Domain** 添加域名，Pages 在 **Custom domains → Set up a custom domain** 添加。
- **人机验证**　在 [Turnstile](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) 为站点创建组件。在项目 **Settings → Variables and Secrets** 中将 `TURNSTILE_SITE_KEY` 设为文本变量，`TURNSTILE_SECRET_KEY` 设为密钥，保存并重新部署。两项同时配置或同时留空。
- **提示仅包含静态资源，或接口返回首页**　在 **Settings → Build** 连接 GitHub，选择仓库根目录并移除旧的 `--assets` 参数，按上表重新部署。确认提交包含 [wrangler.jsonc](./wrangler.jsonc) 和 [Worker 入口](./cloudflare/worker.mjs)。

</details>

<details>
<summary><strong>隐私、限流与数据清理</strong></summary>

- **加密**　浏览器用 AES-256-GCM 加密正文、附件、文件名和类型。收件链接中 [`#` 后的部分](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)用于生成密钥，应用不会将它或密码发给接口。二维码使用本地 [uqr](./public/vendor/uqr.LICENSE.txt) 生成。未设密码时，完整链接或二维码即可领取。
- **管理**　服务端保存二进制密文、加密参数、时限、次数和管理凭证摘要。仅主动刷新或确认销毁时提交管理凭证。有效期由页面本地倒数。网络中断可能已扣次数，应用不会自动重新领取。
- **频率**　同一来源每分钟创建 10 次、领取 60 次、查询与销毁合计 20 次。Workers 按 [Cloudflare 节点近似计数](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)，Pages 和本地按运行实例计数。共享网络可能共用额度。遇到 429 请按提示等待。高流量站点可启用 Turnstile，并在 Dashboard 查看实际用量。
- **过期与清理**　链接到期立即停止领取。Workers 定时清理，Pages 在领取和新建时清理过期记录。存储服务的恢复历史中可能仍有密文。

</details>

## 本地运行

安装 [Node.js](https://nodejs.org/) 24 或更高版本。通过 **Code → Download ZIP** 下载并解压，在含 `package.json` 的目录打开终端。

```sh
npm start
```

打开 [127.0.0.1:8788](http://127.0.0.1:8788) 试发密信。按 `Ctrl+C` 停止，重启后本地数据清空。可在同一目录运行 `npm test`、`npm run check` 和 `npm run build`。

## English

**EmberNote** encrypts text, files and filenames in your browser. The default link allows **one view within one day**. The page clears **10 seconds after decryption**.

1. Write a note, then choose **Image** or **File** below the text box. You can also paste a screenshot or drop up to **8 files totaling 5 MiB**. Files can be sent alone. The browser suggests reading times for longer notes. Choose **Custom** for expiry (1 minute to 30 days), shared views (1–100) and the timer (1–3,600 seconds).
2. Set or generate an optional password. Select **Create secret link** and wait for upload and save confirmation. Share the full **recipient link** (22 characters after `#`) or its locally generated QR code. Use the system share sheet where available. Send the password separately.
3. Save the **private management link** to check claims or revoke future access. Status updates only on request. Claims do not prove that a note was read. The last claim deletes the record. Revocation cannot recall delivered copies, downloads or screenshots.
4. **Open note** uses one view. Retry a wrong password on the same page. Pinch to zoom or swipe to change images. Switching away hides the content by default. The timer keeps running. Choose English or Chinese and a dark, light or system theme in the header.

### Deploy to Workers

[Deploy a copy](https://deploy.workers.cloudflare.com/?url=https://github.com/huades/embernote) or connect an existing repository in the [dashboard](https://dash.cloudflare.com/) under **Workers & Pages → Create application → GitHub**.

1. Authorize and select the repo. Name the Worker `embernote` and use the repository root. Set **Build command** to `npm run build` and **Deploy command** to `npm run deploy`. Leave output and variables blank. Choose **Save and Deploy**. Cloudflare provisions `NOTES` for messages and files.
2. In **Settings → Build → Branch control**, set the production branch to `main`. Pushes and merges trigger deployments. Check the commit under **Deployments**.
3. Visit `/api/config` on your `*.workers.dev` or `*.pages.dev` site. Expect `{"siteKey":""}` by default. Send an image with 3 views, claim it once, refresh the sender status and check for 2 remaining. Revoke access and verify the link no longer works. If the API returns HTML, deploy from the repo root and remove any `--assets` override.

Keep the existing storage when upgrading. Binary ciphertext, encryption parameters, limits and a management credential digest are stored server-side. The recipient fragment and password stay out of API requests. The client never retries a claim automatically. Per-source thresholds per minute are 10 creates, 60 claims and 20 combined status checks and revocations. [Workers counters](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) are approximate per location. Pages uses per-instance counters.

<details>
<summary><strong>Pages, custom domains and Turnstile</strong></summary>

1. Create or reuse a D1 database. Under **Create application → Continue to Pages → Import an existing Git repository**, authorize GitHub, select the repo and choose **Begin setup**. Use the repository root, `main`, preset `None`, build command `exit 0` and output `public`. Choose **Save and Deploy**.
2. In production **Settings → Bindings → Add → D1 database**, bind it as `DB`. Save and choose **Deployments → Retry deployment**. Enable automatic production branch deployments under **Settings → Build → Branch control**. Tables are created on first use. Files need no extra binding. Switching platforms does not migrate notes.
3. Add a domain under **Settings → Domains & Routes** on Workers or **Custom domains** on Pages. For Turnstile, set `TURNSTILE_SITE_KEY` as text and `TURNSTILE_SECRET_KEY` as a secret under **Settings → Variables and Secrets**, then redeploy. Otherwise leave both unset.

</details>

### Run locally

Install [Node.js](https://nodejs.org/) 24+, extract **Code → Download ZIP** and run `npm start` in the folder containing `package.json`. Open [127.0.0.1:8788](http://127.0.0.1:8788). Restarting clears local notes. Run `npm test`, `npm run check` and `npm run build` in the same folder.
