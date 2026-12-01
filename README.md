# K-Menu

A powerful command palette extension for Freelens.

<!-- markdownlint-disable MD013 -->

[![GitHub](https://img.shields.io/github/stars/ThatCatDev/freelens-ext-k-menu?style=flat&label=GitHub%20%E2%AD%90)](https://github.com/ThatCatDev/freelens-ext-k-menu)
[![Release](https://img.shields.io/github/v/release/ThatCatDev/freelens-ext-k-menu?display_name=tag&sort=semver)](https://github.com/ThatCatDev/freelens-ext-k-menu)

<!-- markdownlint-enable MD013 -->

K-Menu provides a fast, keyboard-driven command palette for navigating and managing Kubernetes resources in Freelens.

## Features

- **Search every resource** of the current cluster, custom resources included,
  best match first, with kubectl short names (`po`, `deploy`, `svc`) and
  recently opened resources on top
- **Filters**: any kind as a prefix (`pod:`, `deploy:`, `certificate:`),
  `kind:`, `namespace:` (`ns:`) and `node:`, with counts
- **Actions** on any result: open, logs, copy name or kubectl command, delete
- **Commands**: `/cluster`, `/logs`, `/delete`, `/refresh`
- **Shortcut**: ⌘K on macOS, Ctrl+K on Linux and Windows, configurable
- Follows the Freelens light and dark themes

See [COMMAND_PALETTE.md](COMMAND_PALETTE.md) for the keys and commands.

## Requirements

- Freelens >= 2.0.0. Freelens 2 changed the extension API, so K-Menu 1.x is for
  Freelens 1.x only.

## Install

Open Freelens and go to Extensions (`ctrl`+`shift`+`E` or `cmd`+`shift`+`E`),
and paste the URL of the latest `thatcatdev-k-menu-{version}.tgz` from the
[Releases page](https://github.com/ThatCatDev/freelens-ext-k-menu/releases),
or download it and drop the file into the window. Each release publishes a
`.tgz.sha256` checksum next to the tarball, so Freelens verifies the download
and enables the extension at once.

It can also be installed from the
[Package Manager](https://github.com/ThatCatDev/freelens-ext-package-manager)
extension.

## Build from the source

You can build the extension using this repository.

### Prerequisites

Use [mise-en-place](https://mise.jdx.dev/) to install the pinned Node.js and
pnpm (see `mise.toml`), or install Node.js from `.nvmrc` and pnpm yourself:

```sh
mise install
```

### Build extension

```sh
pnpm i
pnpm build
pnpm pack
```

`pnpm build` writes `dist/main.js`, `dist/renderer.js` and `dist/renderer.css`;
`pnpm pack` makes the tarball, which you can install from the Extensions page.

### Development loop

In Freelens, install this checkout's **directory** from the Extensions page.
Freelens registers it in place as a development install. Then run:

```sh
pnpm dev
```

Every rebuild reloads the extension in Freelens; there is nothing to restart.

### Check code statically

```sh
pnpm lint:check
```

or

```sh
pnpm trunk:check
```

and

```sh
pnpm type:check
pnpm test:unit
pnpm build
pnpm knip:check
```

### Testing the extension with unpublished Freelens

In Freelens working repository:

```sh
rm -f *.tgz
pnpm i
pnpm build
pnpm pack -r
```

then for extension:

```sh
echo "overrides:" >> pnpm-workspace.yaml
for i in ../freelens/*.tgz; do
  name=$(tar zxOf $i package/package.json | jq -r .name)
  echo "  \"$name\": $i" >> pnpm-workspace.yaml
done

pnpm clean:node_modules
pnpm build
```

## License

Copyright (c) 2025 Freelens Authors.

[MIT License](https://opensource.org/licenses/MIT)
