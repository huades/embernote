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
  <sub>演示 5 秒，默认 10 秒 · <a href="./docs/preview.webp">撰写截图</a> · <a href="./docs/fuse.webp">阅读截图</a></sub>
</p>

## 收发密信

1. **写信**　无需注册。输入文字、粘贴截图或拖入文件。可以只发附件，每封最多 **8 个，合计 5 MiB**。
2. **分享**　选好阅读条件，点击「生成密信链接」→「复制链接」。保留 `#` 后的 22 个字符，密码请另行发送。
3. **阅读**　点击「确认阅读」，解密后引线开始燃烧。放大图片不会暂停计时，也可点击「立即焚毁本页」。

| 设置 | 默认 | 自定义范围 |
| --- | --- | --- |
| 有效期 | **1 天** | 1 分钟–30 天 |
| 阅读次数 | **1 次** | 1–100 次 |
| 倒计时 | **10 秒** | 1–3600 秒 |

> **打开链接不扣次数。** 所有收件人共用阅读次数，领取密文时扣一次，最后一次领取后服务器删除记录。密码输错可在当前页重试，请勿刷新。页面焚毁后，已下载的文件和截图仍会保留。

## 部署到 Cloudflare

推荐 **Workers**。文字和附件共用自动配置的 `NOTES` 存储，无需手动绑定数据库或填写环境变量。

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

**验证部署**　访问 `*.workers.dev` 站点的 `/api/config`，默认应返回 `{"siteKey":""}`。用默认设置发一封带图密信，在新标签页确认阅读。10 秒后图片和正文应一起消失，再次领取应提示失效。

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
<summary><strong>加密与数据清理</strong></summary>

- **隐私**　浏览器用 AES-256-GCM 加密正文、附件、文件名和类型。接口可见密文大小、时间和次数设置。链接中 [`#` 后的部分](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)用于生成密钥，应用不会将它或密码发给接口。未设密码时，拿到完整链接的人都能在有效期和剩余次数内领取。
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

1. Write a note, paste a screenshot or drop up to **8 files totaling 5 MiB**. Files can be sent on their own.
2. Choose **Custom** to set expiry (1 minute to 30 days), shared views (1–100) or the timer (1–3,600 seconds). Select **Create secret link → Copy link**. Keep all 22 characters after `#` and send any password separately.
3. Select **Open note** to use one view. The server deletes the record on the last claim. Retry a wrong password on the same page. The timer continues during image previews. Downloads and screenshots remain on your device.

### Deploy to Workers

[Deploy a copy](https://deploy.workers.cloudflare.com/?url=https://github.com/huades/embernote) or connect an existing repository in the [dashboard](https://dash.cloudflare.com/) under **Workers & Pages → Create application → GitHub**.

1. Authorize and select the repo. Name the Worker `embernote` and use the repository root. Set **Build command** to `npm run build` and **Deploy command** to `npm run deploy`. Leave output and variables blank. Choose **Save and Deploy**. Cloudflare provisions `NOTES` for messages and files.
2. In **Settings → Build → Branch control**, set the production branch to `main`. Pushes and merges trigger deployments. Check the commit under **Deployments**.
3. Visit `/api/config` on your `*.workers.dev` or `*.pages.dev` site. Expect `{"siteKey":""}` by default. Send an image, read it in a new tab and check that a second claim fails. If the API returns HTML, deploy from the repo root and remove any `--assets` override.

<details>
<summary><strong>Pages, custom domains and Turnstile</strong></summary>

1. Create or reuse a D1 database. Under **Create application → Continue to Pages → Import an existing Git repository**, authorize GitHub, select the repo and choose **Begin setup**. Use the repository root, `main`, preset `None`, build command `exit 0` and output `public`. Choose **Save and Deploy**.
2. In production **Settings → Bindings → Add → D1 database**, bind it as `DB`. Save and choose **Deployments → Retry deployment**. Enable automatic production branch deployments under **Settings → Build → Branch control**. Tables are created on first use. Files need no extra binding. Switching platforms does not migrate notes.
3. Add a domain under **Settings → Domains & Routes** on Workers or **Custom domains** on Pages. For Turnstile, set `TURNSTILE_SITE_KEY` as text and `TURNSTILE_SECRET_KEY` as a secret under **Settings → Variables and Secrets**, then redeploy. Otherwise leave both unset.

</details>

### Run locally

Install [Node.js](https://nodejs.org/) 24+, extract **Code → Download ZIP** and run `npm start` in the folder containing `package.json`. Open [127.0.0.1:8788](http://127.0.0.1:8788). Restarting clears local notes. Run `npm test`, `npm run check` and `npm run build` in the same folder.
