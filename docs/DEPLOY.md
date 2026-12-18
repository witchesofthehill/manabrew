# 从 Git Origin 部署

## 前提

- Linux x86_64，已安装 Docker、Docker Compose 和 Git。
- 应用域名和 Relay 域名已解析到服务器。
- 已授权发布 TCP 80／443；Relay 的 9443／9444 不暴露到公网。
- 使用个人仓库中已经审核的完整 commit，不使用浮动 `latest`。
- 邮箱账号登录需要已验证的 Resend 发信域名和仅发送权限的 API Key。

以下命令均在服务器执行。

## 首次部署

```bash
export ORIGIN_URL='https://github.com/xuchengvcc/my_MTG.git'
export DEPLOY_ROOT='/opt/my_mtg'
export REPO_DIR="$DEPLOY_ROOT/repo"
export DEPLOY_COMMIT='填写origin/main中审核后的完整commit'
export RELEASE_ID='填写本次发布ID'

mkdir -p "$DEPLOY_ROOT"
git clone --filter=blob:none --single-branch --branch main \
  "$ORIGIN_URL" "$REPO_DIR"
cd "$REPO_DIR"
git merge-base --is-ancestor "$DEPLOY_COMMIT" origin/main
git switch --detach "$DEPLOY_COMMIT"
git rev-parse HEAD
git submodule status forge

cd deploy
./init-secrets.sh
./preflight.sh
./deploy.sh "$RELEASE_ID"
```

`init-secrets.sh` 会交互式询问两个域名、私人访问账号、Resend API Key 和发件地址，并生成 Relay／Hub 密钥及密码哈希。不要覆盖已有 `.env`，不要把密码或密钥写入命令、Git 或日志。

预构建镜像不要求下载 Forge 工作树；只有需要源码构建时才执行：

```bash
cd "$REPO_DIR"
git submodule update --init --recursive --depth 1 --recommend-shallow
```

## 验证

```bash
cd "$REPO_DIR/deploy"
docker compose --env-file .env -f compose.yml ps
docker compose --env-file .env -f compose.yml exec -T relay \
  curl -fsS http://localhost:9444/health

printf 'App domain: '
read -r APP_DOMAIN
curl --silent --show-error --output /dev/null \
  --write-out 'unauthenticated=%{http_code}\n' "https://$APP_DOMAIN/"
curl --user owner --head "https://$APP_DOMAIN/"
curl --silent --show-error --output /dev/null \
  --write-out 'symbol=%{http_code} %{content_type}\n' \
  "https://$APP_DOMAIN/scryfall-symbols/W.svg"
```

预期：

- 未登录主页面返回 `401`。
- `curl --user owner` 交互式输入密码后返回 `200`。
- 五色 SVG 返回 `200 image/svg+xml`。
- 浏览器中 `window.crossOriginIsolated === true`。
- 实际验证牌组导入、卡图、五色图标和一场玩家手动对 AI 对局。

## 更新

先完成构建和测试，再将审核后的提交部署到生产：

```bash
export DEPLOY_COMMIT='填写origin/main中审核后的新commit'
export RELEASE_ID='填写新发布ID'

cd "$REPO_DIR"
git status --short
git fetch origin main
git merge-base --is-ancestor "$DEPLOY_COMMIT" origin/main
git switch --detach "$DEPLOY_COMMIT"
git rev-parse HEAD
git submodule status forge

cd deploy
./preflight.sh
./deploy.sh "$RELEASE_ID"
```

部署记录保存在 `/opt/my_mtg/state/releases/`，当前版本记录在 `/opt/my_mtg/state/current-release`。

## 回滚

```bash
export RELEASE_ID='填写要恢复的已有发布ID'

ls -1 /opt/my_mtg/state/releases
cd "$REPO_DIR/deploy"
./rollback.sh "$RELEASE_ID"
./preflight.sh
docker compose --env-file .env -f compose.yml ps
```

回滚后重新执行上面的 HTTPS、公开访问与邮箱登录、五色符号、Relay 和实际对局验证。

## 日志与状态

```bash
cd "$REPO_DIR/deploy"
docker compose --env-file .env -f compose.yml ps
docker compose --env-file .env -f compose.yml logs --tail 100 web
docker compose --env-file .env -f compose.yml logs --tail 100 relay
docker compose --env-file .env -f compose.yml logs --tail 100 caddy
docker stats --no-stream
```

不要运行会打印完整密钥环境的 `docker compose config`；配置检查统一使用 `./preflight.sh`。

## 数据与安全

- `.env` 权限必须为 `600`，不得提交到 Git。
- 仅 Caddy 发布 80／443，内部端口不得直接暴露。
- 网站不使用 owner Basic Auth；Manabrew 原生邮箱账号负责登录和牌组同步，共享 Relay 密钥不是用户账号。
- 登录账号的牌组保存在 Hub 的 SQLite 数据库中；未登录牌组仍保存在当前浏览器。设置同步和对局恢复需要分别验收。
- `hub-data` 卷保存账号数据库和 JWT 密钥，升级前必须备份并验证恢复。
- 当前没有跨设备对局接续保证。
- 不自动追随 `latest`，不未经测试升级生产。
- 保留 Manabrew AGPL、Forge GPL 和第三方许可说明。
