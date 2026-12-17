# Studio setup

Soma Studio is an empty company with the Studio reporting hierarchy and 44 Direct Codex agents. The setup copies the agent instructions, model and reasoning settings, working limits, and assigned skills. The repo ships 77 supplemental skills and the bundled Soma ADP operating skill. The Studio roster has one paused profile. Automatic heartbeats start disabled for every profile.

## Start an empty instance

Run these commands from the repository root after building the app. The checkout includes the app, sidebar plugin, roster, and skills. Keep instance data in a separate directory outside the checkout. Use an absolute data path without symlink components so the app can create managed agent instruction files.

```sh
mkdir -p "$HOME/.soma-studio/skills"
export SOMA_ADP_HOME="$(cd "$HOME/.soma-studio" && pwd -P)"
export SOMA_ADP_SKILLS_ROOT="$SOMA_ADP_HOME/skills"
export SOMA_ADP_BUNDLED_SKILL_DIR="$(pwd -P)/skills/soma-adp"
ln -s "$SOMA_ADP_BUNDLED_SKILL_DIR" "$SOMA_ADP_SKILLS_ROOT/soma-adp"

SOMA_ADP_DEPLOYMENT_MODE=authenticated SOMA_ADP_DEPLOYMENT_EXPOSURE=private pnpm dev:once
```

Open the app at <http://127.0.0.1:3100>. Create your account and claim the instance. In a second terminal, run these commands from the repository root.

```sh
export SOMA_ADP_HOME="$(cd "$HOME/.soma-studio" && pwd -P)"
pnpm exec tsx cli/src/index.ts auth login --api-base http://127.0.0.1:3100
pnpm soma:install-sidebar --api-base http://127.0.0.1:3100
pnpm soma:install-studio --api-base http://127.0.0.1:3100
```

The setup applies the Studio instance settings, imports the company with agents paused, and checks the instruction bundles. Run `codex login` with your own subscription on the app host. Then activate the roster using the company ID printed by the installer. The activation waits for the runtime checks, and the same command can resume an interrupted activation.

```sh
pnpm soma:install-studio --api-base http://127.0.0.1:3100 --resume-company <company-id>
```

The company starts with no projects, tasks, chats, assets, or integration accounts. Connect your own OpenAI subscription for Direct Codex. Your OpenAI account must have access to the models named in the roster. Set up only the other integrations you plan to use. The starter uses the receiving host's Codex sandbox policy. An instance administrator who wants Studio's unrestricted execution policy must choose that policy for their own installation.

The versioned [company manifest](starter/company/.soma-adp.yaml) is also available for a manual Company Import. The setup command applies the separate [instance settings](starter/studio-settings.json).

## Starter agent attribution

The example company includes role instructions adapted from [Agency Agents](https://github.com/msitarzewski/agency-agents/blob/main/LICENSE).

<details>
<summary>Agency Agents license</summary>

```text
MIT License

Copyright (c) 2025 AgentLand Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
