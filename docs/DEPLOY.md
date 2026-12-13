# Deployment Guide

本文件只保留个人部署的常用操作。上游完整部署说明保留在上游仓库，维护记录见 `docs/VALIDATION.md`。

## 当前部署

| 项目 | 当前值 |
| --- | --- |
| 游戏地址 | `https://play.mymtg.asia/` |
| Relay 地址 | `relay.mymtg.asia` |
| 当前发布 | `v3.102.1-private.1` |
| Manabrew 基线 | `v3.102.1` / `eae43ad3586eb9a965ed32b04fcca36d5e109b3f` |
| 私人 Web 源码 | `d186dc2fc57711a5c4284abb7a52090801867d69` |
| Forge submodule | `9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec` |
| 私人 Web digest | `sha256:301e2c2e3a05f666c8b1ca163d1dac532e5068f5f5ff5d2efcda75ce3db7dea3` |
| 构建记录 | GitHub Actions run `49071447268` |

服务器为 Debian 12 x86_64，2 CPU、3,562 MiB 内存、无 swap。Docker、Compose 和 Git 已安装。

部署结构：

- **Caddy**：HTTPS、Basic Auth、反向代理；仅暴露 80／443。
- **Web**：私人镜像，使用同源五色符号；不公开端口。
- **Relay**：官方固定镜像；9443／9444 仅在内部网络。
- **Forge node**：官方固定镜像；最多一个房间和一场 node 对局。

完整镜像 digest 见 `deploy/VERSIONS.lock` 和 `deploy/compose.yml`。生产不使用 `latest`。

## 常用命令

### 连接服务器

在本地 Bash 执行一次：

```bash
export SERVER='root@47.107.109.0'
export SSH_KEY="$HOME/.ssh/my_mtg_deploy_ed25519"
export KNOWN_HOSTS="$HOME/MTG_projects/MTG_Games/tmp/ssh-known-hosts"
SSH_OPTS=(
  -i "$SSH_KEY"
  -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=yes
  -o "UserKnownHostsFile=$KNOWN_HOSTS"
)
```

然后连接：

```bash
ssh "${SSH_OPTS[@]}" "$SERVER"
```

### 查看状态和日志

以下命令在服务器执行：

```bash
cd /opt/my_mtg/repo/deploy
./preflight.sh
docker compose --env-file .env -f compose.yml ps
docker compose --env-file .env -f compose.yml logs --tail 100 web
docker compose --env-file .env -f compose.yml logs --tail 100 relay
docker stats --no-stream
```

不要执行会打印完整环境的 `docker compose config`。不要查看或上传 `.env` 内容。

## 首次迁移到 Git origin

当前 `/opt/my_mtg/repo` 是没有 `.git` 的源代码归档，这是早期服务器克隆停滞时的临时方案。运行中的容器不依赖 Mac，但后续部署应改为个人 origin 的审核提交。

迁移原则：

1. 先提交、推送并合并部署配置和本文档。
2. 记录合并后的 `origin/main` commit，部署时写死这个 commit，不追随浮动分支。
3. 在服务器克隆到新目录，核对配置和私密 `.env` 后才切换。
4. 旧归档完整保留在 `/opt/my_mtg/state/`，不删除。
5. 仅重建一次 Caddy 以重新绑定配置文件；Web、Relay、Forge node 不重启。

完整命令见文末“Git-backed 迁移附录”。迁移完成后，日常使用下面的标准更新和回滚流程。

## 更新流程

1. 按 `docs/UPDATE.md` 从 upstream 创建更新分支，不直接升级生产 `main`。
2. 固定 Manabrew、Forge submodule 和镜像 digest。
3. 运行构建、卡池检查和真实浏览器对局；页面可打开不等于验收通过。
4. 将审核后的镜像写入 `deploy/compose.yml` 和 `deploy/VERSIONS.lock`。
5. 由维护者提交、推送并打标签。不要推送 `v*` 标签，以免触发上游发布工作流。
6. 先部署隔离测试环境，通过后再更新生产。

Git-backed 服务器目录使用：

```bash
cd /opt/my_mtg/repo/deploy
./preflight.sh
./deploy.sh RELEASE_ID
```

部署必须来自个人 origin 的审核 commit，不再从 Mac 上传源代码归档或配置副本。

## 回滚

```bash
cd /opt/my_mtg/repo/deploy
./rollback.sh RELEASE_ID
```

完整原则见 `docs/ROLLBACK.md`。回滚不得删除卷、镜像、发布记录或牌组数据。首次 Git 迁移本身的回滚见附录。

## 验收清单

- 未登录的主页面和 `/config.js` 返回 `401`。
- 五色 SVG 返回 `200 image/svg+xml`。
- HTTPS 证书有效，`window.crossOriginIsolated === true`。
- 五色符号、系列图标、卡背和 Scryfall 卡图正常显示。
- 能导入 60 张测试牌组，强制刷新后仍保留。
- 完成一场真实玩家手动对 AI 对局，而不是 AI 自动对战。
- 使用第二台设备测试页面、Relay、卡图和实际对局。
- 记录活动对局的内存和 CPU；空闲占用不能代表对局负载。

## 数据和安全限制

- `.env` 权限必须为 `600`；密码只保存 bcrypt 哈希，Relay 密钥只保存在服务器私密配置中。
- Basic Auth 是私人访问层，不是用户账号系统；共享 Relay 密钥也不是账号系统。
- 当前没有 Hub／账号同步。牌组和设置保存在各设备当前浏览器中，换设备不会自动继承。
- Community 的 `Failed to fetch` 是未部署 Hub 的已知限制。
- 卡资料和卡图依赖运行时 Scryfall；本项目不是离线客户端。
- 不新增卡图反向代理，不下载完整卡图或 MTGJSON 批量数据到仓库。
- 保留 Manabrew AGPL、Forge GPL 和第三方许可；公开提供修改后的网络服务时保留对应源码获取方式。

<details>
<summary><strong>Git-backed 迁移附录：从临时归档切换到个人 origin（待审核合并后执行）</strong></summary>

这些命令只用于首次迁移。执行前必须将 `REVIEWED_ORIGIN_COMMIT` 替换为合并后的个人 `origin/main` 的完整 40 位 commit，并核对它包含当前私人 Web digest 和本文档。

### 1. 固定审核提交并检查路径

```bash
export REVIEWED_ORIGIN_COMMIT='替换为合并后的40位commit'
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
for path in \
  /opt/my_mtg/repo-origin \
  /opt/my_mtg/repo-failed-git \
  /opt/my_mtg/state/archive-pre-origin-v3.102.1-private.1
do
  [ ! -e "$path" ] || { printf "refusing to overwrite %s\n" "$path" >&2; exit 1; }
done
[ ! -d /opt/my_mtg/repo/.git ]
df -h /'
```

### 2. 从 origin 克隆到新目录

低速度超时用于识别再次停滞的连接。失败时保留现有运行环境，不上传 Mac 归档。

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
GIT_TERMINAL_PROMPT=0 timeout 240 git \
  -c http.lowSpeedLimit=1024 \
  -c http.lowSpeedTime=60 \
  clone --filter=blob:none --single-branch --branch main \
  https://github.com/xuchengvcc/my_MTG.git \
  /opt/my_mtg/repo-origin'
```

### 3. 核对提交、Forge、配置和私密环境

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" "REVIEWED_COMMIT='$REVIEWED_ORIGIN_COMMIT' bash -s" <<'REMOTE'
set -euo pipefail
actual=$(git -C /opt/my_mtg/repo-origin rev-parse HEAD)
[ "$actual" = "$REVIEWED_COMMIT" ]
[ "$(git -C /opt/my_mtg/repo-origin remote get-url origin)" = "https://github.com/xuchengvcc/my_MTG.git" ]
[ "$(git -C /opt/my_mtg/repo-origin ls-tree HEAD forge | awk '{print $3}')" = "9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec" ]
git -C /opt/my_mtg/repo-origin remote add upstream https://github.com/witchesofthehill/manabrew.git
git -C /opt/my_mtg/repo-origin status --short
[ ! -e /opt/my_mtg/repo-origin/deploy/.env ]
install -m 600 /opt/my_mtg/repo/deploy/.env /opt/my_mtg/repo-origin/deploy/.env
cmp -s /opt/my_mtg/repo/deploy/.env /opt/my_mtg/repo-origin/deploy/.env
diff -u /opt/my_mtg/repo/deploy/compose.yml /opt/my_mtg/repo-origin/deploy/compose.yml
diff -u /opt/my_mtg/repo/deploy/Caddyfile /opt/my_mtg/repo-origin/deploy/Caddyfile
diff -u /opt/my_mtg/repo/deploy/VERSIONS.lock /opt/my_mtg/repo-origin/deploy/VERSIONS.lock
active_web=$(docker inspect --format '{{.Config.Image}}' my-mtg-web-1)
new_web=$(awk '/^  web:/{found=1;next} found && /image:/{print $2;exit}' /opt/my_mtg/repo-origin/deploy/compose.yml)
[ "$active_web" = "$new_web" ]
cd /opt/my_mtg/repo-origin/deploy
./preflight.sh
printf 'origin_commit=%s\nforge_submodule=verified\nenvironment=matched\nconfiguration=matched\n' "$actual"
REMOTE
```

### 4. 切换目录并仅重建 Caddy

此步骤有短暂 HTTPS 中断。Docker 命名卷不变，证书数据保留。

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
mv /opt/my_mtg/repo /opt/my_mtg/state/archive-pre-origin-v3.102.1-private.1
mv /opt/my_mtg/repo-origin /opt/my_mtg/repo
cd /opt/my_mtg/repo/deploy
./preflight.sh
docker compose --env-file .env -f compose.yml up -d --force-recreate --no-deps caddy
docker compose --env-file .env -f compose.yml ps'
```

### 5. 验证迁移结果

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" "REVIEWED_COMMIT='$REVIEWED_ORIGIN_COMMIT' bash -s" <<'REMOTE'
set -euo pipefail
[ "$(git -C /opt/my_mtg/repo rev-parse HEAD)" = "$REVIEWED_COMMIT" ]
[ "$(tr -d '\n' < /opt/my_mtg/state/current-release)" = "v3.102.1-private.1" ]
app=$(curl --silent --show-error --noproxy "*" --resolve play.mymtg.asia:443:127.0.0.1 \
  --retry 3 --retry-delay 2 --retry-all-errors --max-time 20 --output /dev/null \
  --write-out "%{http_code} %{ssl_verify_result}" https://play.mymtg.asia/)
config=$(curl --silent --show-error --noproxy "*" --resolve play.mymtg.asia:443:127.0.0.1 \
  --output /dev/null --write-out "%{http_code} %{ssl_verify_result}" https://play.mymtg.asia/config.js)
symbol=$(curl --silent --show-error --noproxy "*" --resolve play.mymtg.asia:443:127.0.0.1 \
  --output /dev/null --write-out "%{http_code} %{ssl_verify_result} %{content_type}" \
  https://play.mymtg.asia/scryfall-symbols/W.svg)
printf "app=%s\nconfig=%s\nsymbol=%s\n" "$app" "$config" "$symbol"
[ "$app" = "401 0" ]
[ "$config" = "401 0" ]
[ "$symbol" = "200 0 image/svg+xml" ]
docker exec my-mtg-relay-1 curl -fsS http://localhost:9444/health
printf "\n"
printf "%s\n" "$REVIEWED_COMMIT" > /opt/my_mtg/state/git-origin-commit
date -u +%Y-%m-%dT%H:%M:%SZ > /opt/my_mtg/state/git-migrated-at
git -C /opt/my_mtg/repo status --short
printf '%s\n' 'git_backed_migration=complete'
REMOTE
```

最后在浏览器重新检查登录、隔离、五色图标、牌组和实际对局。基础命令通过不等于浏览器验收通过。

### 6. 迁移失败时恢复旧归档

克隆或预检失败且尚未切换目录时，不需要回滚。只有新目录已经切换且必须撤回时才执行：

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
[ -d /opt/my_mtg/state/archive-pre-origin-v3.102.1-private.1 ]
[ -d /opt/my_mtg/repo/.git ]
[ ! -e /opt/my_mtg/repo-failed-git ]
mv /opt/my_mtg/repo /opt/my_mtg/repo-failed-git
mv /opt/my_mtg/state/archive-pre-origin-v3.102.1-private.1 /opt/my_mtg/repo
cd /opt/my_mtg/repo/deploy
./preflight.sh
docker compose --env-file .env -f compose.yml up -d --force-recreate --no-deps caddy
docker compose --env-file .env -f compose.yml ps'
```

失败的新 Git 目录也会保留，不删除。恢复后重新验证 HTTPS、Basic Auth、五色符号和 Relay。

</details>
