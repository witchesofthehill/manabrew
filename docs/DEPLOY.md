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

## 更新流程

1. 按 `docs/UPDATE.md` 从 upstream 创建更新分支，不直接升级生产 `main`。
2. 固定 Manabrew、Forge submodule 和镜像 digest。
3. 运行构建、卡池检查和真实浏览器对局；页面可打开不等于验收通过。
4. 将审核后的镜像写入 `deploy/compose.yml` 和 `deploy/VERSIONS.lock`。
5. 由维护者提交、推送并打标签。不要推送 `v*` 标签，以免触发上游发布工作流。
6. 先部署隔离测试环境，通过后再更新生产。

对于正常的 Git-backed 服务器目录：

```bash
cd /opt/my_mtg/repo/deploy
./preflight.sh
./deploy.sh RELEASE_ID
```

当前服务器目录来自固定提交的源代码归档，没有 `.git` 元数据，因此本次使用了下方归档兼容命令。后续更新应优先恢复 Git-backed 工作副本，不要直接覆盖现有目录。

## 回滚

Git-backed 环境：

```bash
cd /opt/my_mtg/repo/deploy
./rollback.sh RELEASE_ID
```

当前归档环境的本次回滚命令见下方折叠附录。完整原则见 `docs/ROLLBACK.md`。回滚不得删除卷、镜像、发布记录或牌组数据。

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
<summary><strong>附录：本次私人 Web 更新的完整归档兼容命令（已执行，不要重复运行）</strong></summary>

本次只将 Web 更新为 `ghcr.io/xuchengvcc/manabrew-web@sha256:301e2c2e3a05f666c8b1ca163d1dac532e5068f5f5ff5d2efcda75ce3db7dea3`。Caddy、Relay 和 Forge node 不变。

### 1. 本地预检、拉取镜像并上传配置

```bash
export LOCAL_REPO="$HOME/MTG_projects/MTG_Games/my_MTG"
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
cd /opt/my_mtg/repo/deploy
./preflight.sh
for path in \
  /opt/my_mtg/state/compose.v3.102.1-private.1.upload \
  /opt/my_mtg/state/VERSIONS.v3.102.1-private.1.upload \
  /opt/my_mtg/state/compose.before-v3.102.1-private.1.yml \
  /opt/my_mtg/state/VERSIONS.before-v3.102.1-private.1.lock \
  /opt/my_mtg/state/releases/v3.102.1-private.1
do
  [ ! -e "$path" ] || { printf "refusing to overwrite %s\n" "$path" >&2; exit 1; }
done
image=ghcr.io/xuchengvcc/manabrew-web@sha256:301e2c2e3a05f666c8b1ca163d1dac532e5068f5f5ff5d2efcda75ce3db7dea3
docker pull "$image"
docker image inspect --format "{{.Id}} {{json .RepoDigests}}" "$image"'
scp "${SSH_OPTS[@]}" "$LOCAL_REPO/deploy/compose.yml" \
  "$SERVER:/opt/my_mtg/state/compose.v3.102.1-private.1.upload"
scp "${SSH_OPTS[@]}" "$LOCAL_REPO/deploy/VERSIONS.lock" \
  "$SERVER:/opt/my_mtg/state/VERSIONS.v3.102.1-private.1.upload"
```

### 2. 备份、记录发布并仅重建 Web

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
cd /opt/my_mtg/repo/deploy
cp compose.yml /opt/my_mtg/state/compose.before-v3.102.1-private.1.yml
cp VERSIONS.lock /opt/my_mtg/state/VERSIONS.before-v3.102.1-private.1.lock
cp /opt/my_mtg/state/compose.v3.102.1-private.1.upload compose.yml
cp /opt/my_mtg/state/VERSIONS.v3.102.1-private.1.upload VERSIONS.lock
./preflight.sh
umask 077
record_dir=/opt/my_mtg/state/releases/v3.102.1-private.1
mkdir "$record_dir"
cp compose.yml Caddyfile VERSIONS.lock "$record_dir/"
cp .env "$record_dir/env"
printf "%s\n" d186dc2fc57711a5c4284abb7a52090801867d69 > "$record_dir/manabrew-commit"
printf "%s\n" "9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec forge" > "$record_dir/forge-submodule"
date -u +%Y-%m-%dT%H:%M:%SZ > "$record_dir/recorded-at"
: > "$record_dir/images"
awk "/^[[:space:]]+image:/ {print \$2}" compose.yml | while IFS= read -r image; do
  docker image inspect --format "{{json .RepoDigests}}" "$image" >> "$record_dir/images"
done
printf "%s\n" v3.102.1-private.1 > /opt/my_mtg/state/pending-release
docker compose --env-file .env -f compose.yml up -d --no-deps web
docker compose --env-file .env -f compose.yml ps'
```

### 3. 验证后标记当前版本

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
app=$(curl --silent --show-error --noproxy "*" --resolve play.mymtg.asia:443:127.0.0.1 \
  --output /dev/null --write-out "%{http_code} %{ssl_verify_result}" https://play.mymtg.asia/)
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
docker exec my-mtg-web-1 sh -c "ls /srv/manabrew/assets/forgeharness*.wasm >/dev/null"
printf "%s\n" v3.102.1-private.1 > /opt/my_mtg/state/current-release'
```

登录检查使用交互式密码提示，不把密码写进命令：

```bash
curl --user owner -I "https://play.mymtg.asia/"
```

### 4. 本次归档兼容回滚

```bash
ssh "${SSH_OPTS[@]}" "$SERVER" 'set -eu
cd /opt/my_mtg/repo/deploy
cp /opt/my_mtg/state/compose.before-v3.102.1-private.1.yml compose.yml
cp /opt/my_mtg/state/VERSIONS.before-v3.102.1-private.1.lock VERSIONS.lock
./preflight.sh
docker compose --env-file .env -f compose.yml up -d --no-deps web
printf "%s\n" v3.102.1-public-symbols > /opt/my_mtg/state/current-release
docker compose --env-file .env -f compose.yml ps'
```

</details>
