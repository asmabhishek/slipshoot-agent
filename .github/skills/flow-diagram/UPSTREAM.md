# Upstream

Vendored unchanged from [yokingma/flow-diagram-skill](https://github.com/yokingma/flow-diagram-skill) (`skills/flow-diagram`), commit `55e44fd0327ed5dffe205fa2c5636140f3a46a51`, under the MIT license in [LICENSE](./LICENSE).

- The pinned `flowsvg` runtime installs on first use into `%LOCALAPPDATA%\flowsvg-authoring` (not the repo). Network access is needed once.
- Scratch work goes to `.diagrams/.work/` (git-ignored); final diagrams go to `.diagrams/<name>/`.
- To update, replace this folder with a newer upstream `skills/flow-diagram` and update the commit above. Keep local changes out of these files so updates stay a clean copy.
