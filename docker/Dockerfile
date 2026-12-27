FROM ubuntu:24.04

ARG TARGETARCH

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8 \
    DISPLAY=:1 \
    SCREEN_RESOLUTION=1440x900x24

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    wget \
    gnupg \
    git \
    sudo \
    tmux \
    ripgrep \
    jq \
    unzip \
    xz-utils \
    locales \
    dbus-x11 \
    supervisor \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    xfce4 \
    xfce4-terminal \
    xdg-utils \
    desktop-file-utils \
    python3 \
    python3-pip \
    python3-venv \
    build-essential \
    fonts-liberation \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2t64 \
    libpango-1.0-0 \
    libcairo2 \
    libgtk-3-0 \
    libnotify4 \
    libxss1 \
    libxtst6 \
    && locale-gen en_US.UTF-8 \
    && rm -rf /var/lib/apt/lists/*

# Node.js 22 LTS + Claude Code CLI + OpenAI Codex CLI
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g @anthropic-ai/claude-code @openai/codex \
    && npm cache clean --force \
    && rm -rf /var/lib/apt/lists/*

# Browser (Google Chrome on amd64; Chromium on arm64) + Grok Bot + ChatGPT/Codex App (.deb)
RUN set -eux; \
    if [ "$TARGETARCH" = "amd64" ]; then \
      curl -fsSL -o /tmp/google-chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb; \
      curl -fsSL -o /tmp/grok-bot.deb https://api2.cursor.sh/updates/download/stable/linux-x64/grok-bot-fb0a830618be0c54; \
      curl -fsSL -o /tmp/chatgpt.deb https://persistent.oaistatic.com/codex-app-prod/linux/deb/latest/chatgpt_amd64.deb; \
      apt-get update && apt-get install -y --no-install-recommends /tmp/google-chrome.deb /tmp/grok-bot.deb /tmp/chatgpt.deb; \
      rm -f /tmp/google-chrome.deb /tmp/grok-bot.deb /tmp/chatgpt.deb; \
      printf '#!/bin/sh\nexec /opt/google/chrome/google-chrome --no-sandbox --disable-dev-shm-usage --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 "$@"\n' > /usr/local/bin/google-chrome; \
    elif [ "$TARGETARCH" = "arm64" ]; then \
      curl -fsSL -o /tmp/grok-bot.deb https://api2.cursor.sh/updates/download/stable/linux-arm64/grok-bot-922bf0a2bf7ebaa3; \
      curl -fsSL -o /tmp/chatgpt.deb https://persistent.oaistatic.com/codex-app-prod/linux/deb/latest/chatgpt_arm64.deb; \
      apt-get update && apt-get install -y --no-install-recommends /tmp/grok-bot.deb /tmp/chatgpt.deb; \
      rm -f /tmp/grok-bot.deb /tmp/chatgpt.deb; \
      PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx -y playwright install chromium; \
      chmod -R a+rX /opt/pw-browsers; \
      CHROME_BIN="$(find /opt/pw-browsers -maxdepth 4 -type f -name 'chrome' ! -path '*headless*' | head -n1)"; \
      test -n "$CHROME_BIN"; \
      printf '#!/bin/sh\nexec "%s" --no-sandbox --disable-dev-shm-usage --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 "$@"\n' "$CHROME_BIN" > /usr/local/bin/google-chrome; \
      printf '[Desktop Entry]\nVersion=1.0\nName=Google Chrome (Chromium)\nExec=/usr/local/bin/google-chrome %%U\nTerminal=false\nIcon=web-browser\nType=Application\nCategories=Network;WebBrowser;\nMimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;\n' > /usr/share/applications/google-chrome.desktop; \
    else \
      echo "Unsupported TARGETARCH: $TARGETARCH" >&2; exit 1; \
    fi; \
    chmod +x /usr/local/bin/google-chrome; \
    ln -sf /usr/local/bin/google-chrome /usr/local/bin/chrome; \
    rm -rf /var/lib/apt/lists/*

# Container-safe wrappers for Grok Bot and ChatGPT/Codex App (--no-sandbox for Docker)
RUN GROK_BIN="$(command -v grok-bot || find /opt /usr/bin -maxdepth 4 -iname '*grok*bot*' -type f -executable 2>/dev/null | head -n1)" \
    && if [ -n "$GROK_BIN" ] && [ "$GROK_BIN" != "/usr/local/bin/grok-bot" ]; then \
         printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$GROK_BIN" > /usr/local/bin/grok-bot && \
         chmod +x /usr/local/bin/grok-bot; \
       fi \
    && CHATGPT_BIN="$(command -v chatgpt || find /opt /usr/bin -maxdepth 4 -iname '*chatgpt*' -type f -executable 2>/dev/null | head -n1)" \
    && if [ -n "$CHATGPT_BIN" ] && [ "$CHATGPT_BIN" != "/usr/local/bin/chatgpt" ]; then \
         printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$CHATGPT_BIN" > /usr/local/bin/chatgpt && \
         chmod +x /usr/local/bin/chatgpt; \
       fi

# Claude Desktop (official Anthropic APT repo) + Antigravity App + Antigravity IDE (official Google)
RUN set -eux; \
    mkdir -p /etc/apt/keyrings /usr/share/keyrings; \
    curl -fsSL https://downloads.claude.ai/claude-desktop/key.asc -o /usr/share/keyrings/claude-desktop-archive-keyring.asc; \
    echo "deb [arch=amd64,arm64 signed-by=/usr/share/keyrings/claude-desktop-archive-keyring.asc] https://downloads.claude.ai/claude-desktop/apt/stable stable main" > /etc/apt/sources.list.d/claude-desktop.list; \
    if [ "$TARGETARCH" = "amd64" ]; then \
      AGY_ARCH="linux-x64"; \
    else \
      AGY_ARCH="linux-arm"; \
    fi; \
    curl -fsSL -o /tmp/antigravity.deb "https://storage.googleapis.com/antigravity-public/antigravity-hub/2.43.1-4643048328658944/${AGY_ARCH}/Antigravity.deb"; \
    apt-get update && apt-get install -y --no-install-recommends claude-desktop /tmp/antigravity.deb; \
    rm -f /tmp/antigravity.deb; \
    curl -fsSL -o /tmp/antigravity-ide.tar.gz "https://edgedl.me.gvt1.com/edgedl/release2/j0qc3/antigravity/stable/2.10.0-5643617398816768/${AGY_ARCH}/Antigravity%20IDE.tar.gz"; \
    tar -xzf /tmp/antigravity-ide.tar.gz -C /opt; \
    mv "/opt/Antigravity IDE" /opt/antigravity-ide; \
    rm -f /tmp/antigravity-ide.tar.gz; \
    rm -rf /var/lib/apt/lists/*; \
    printf '#!/bin/sh\nexec /opt/antigravity-ide/antigravity-ide --no-sandbox "$@"\n' > /usr/local/bin/antigravity-ide; \
    chmod +x /usr/local/bin/antigravity-ide; \
    CLAUDE_BIN="$(command -v claude-desktop || find /opt /usr/bin -maxdepth 4 -iname '*claude*desktop*' -type f -executable 2>/dev/null | head -n1)"; \
    if [ -n "$CLAUDE_BIN" ] && [ "$CLAUDE_BIN" != "/usr/local/bin/claude-desktop" ]; then \
      printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$CLAUDE_BIN" > /usr/local/bin/claude-desktop; \
      chmod +x /usr/local/bin/claude-desktop; \
    fi; \
    AGY_BIN="$(command -v antigravity-app || find /opt /usr/bin -maxdepth 4 -iname '*antigravity*' -type f -executable ! -path '/opt/antigravity-ide/*' 2>/dev/null | head -n1)"; \
    if [ -n "$AGY_BIN" ] && [ "$AGY_BIN" != "/usr/local/bin/antigravity-app" ]; then \
      printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$AGY_BIN" > /usr/local/bin/antigravity-app; \
      chmod +x /usr/local/bin/antigravity-app; \
    fi

# Muse Linux Desktop App + rclone/FUSE + PulseAudio + Playwright & Browser Control MCPs + Chrome Policies
RUN set -eux; \
    curl -fsSL -o /tmp/muse-linux.deb "https://github.com/nordicnode/muse-linux/releases/download/v1.4.1/muse-linux_1.4.1_${TARGETARCH}.deb"; \
    apt-get update && apt-get install -y --no-install-recommends /tmp/muse-linux.deb fuse3 rclone pulseaudio pulseaudio-utils; \
    rm -f /tmp/muse-linux.deb && rm -rf /var/lib/apt/lists/*; \
    printf '#!/bin/sh\nexec /opt/Muse/muse-linux --no-sandbox "$@"\n' > /usr/local/bin/muse-linux; \
    chmod +x /usr/local/bin/muse-linux; \
    echo "user_allow_other" >> /etc/fuse.conf; \
    npm install -g playwright @playwright/mcp chrome-devtools-mcp && npm cache clean --force; \
    if [ "$TARGETARCH" = "amd64" ]; then \
      PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx -y playwright install chromium; \
      chmod -R a+rX /opt/pw-browsers; \
    fi; \
    mkdir -p /etc/opt/chrome/policies/managed /etc/chromium/policies/managed; \
    printf '{\n  "DeveloperToolsAvailability": 1,\n  "ExtensionInstallForcelist": [\n    "jnakhhjmpmoohbjgfccbccfoifnmbdjd;https://clients2.google.com/service/update2/crx",\n    "hehggadaopoacecdllhhajmbjkdcmajg;https://clients2.google.com/service/update2/crx",\n    "fcoeoabgfenejglbffodgkkbkcdhcgfn;https://clients2.google.com/service/update2/crx"\n  ]\n}\n' > /etc/opt/chrome/policies/managed/race_extensions.json; \
    cp /etc/opt/chrome/policies/managed/race_extensions.json /etc/chromium/policies/managed/race_extensions.json

# Create non-root user dev
RUN useradd -m -s /bin/bash -G sudo dev \
    && echo "dev ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/dev \
    && chmod 0440 /etc/sudoers.d/dev

USER dev
WORKDIR /home/dev
ENV HOME=/home/dev \
    PATH="/home/dev/.local/bin:/usr/local/bin:/usr/bin:/bin" \
    NODE_PATH="/usr/lib/node_modules" \
    PLAYWRIGHT_BROWSERS_PATH="/opt/pw-browsers"

# Pre-create persisted dirs with dev ownership so Docker volumes inherit dev:dev
RUN mkdir -p \
    /home/dev/workspace \
    /home/dev/shared \
    /home/dev/eval-scripts \
    /home/dev/eval-results \
    /home/dev/Desktop \
    /home/dev/.hermes \
    /home/dev/.claude \
    /home/dev/.codex \
    /home/dev/.grokbot \
    /home/dev/.config/rclone \
    /home/dev/.config/google-chrome \
    /home/dev/.config/xfce4

# Install Hermes Agent + prebuild Webapp UI & Desktop Electron app
RUN git clone --depth 1 https://github.com/NousResearch/hermes-agent.git /tmp/hermes-bootstrap \
    && bash /tmp/hermes-bootstrap/scripts/install.sh --non-interactive --no-gateway-service \
    && rm -rf /tmp/hermes-bootstrap \
    && hermes config set webapp.enabled true \
    && hermes config set webapp.host 0.0.0.0 \
    && hermes config set webapp.port 9120 \
    && hermes webapp --build-only \
    && hermes desktop --build-only

# Desktop shortcuts (GUI apps only, no terminal launchers)
RUN CHROME_ICON="$(find /opt/pw-browsers /opt/google/chrome -name 'product_logo_*.png' 2>/dev/null | sort -V | tail -n1)" \
    && printf '[Desktop Entry]\nType=Application\nName=Google Chrome\nExec=/usr/local/bin/google-chrome %%U\nIcon=%s\nTerminal=false\nCategories=Network;WebBrowser;\n' "${CHROME_ICON:-google-chrome}" > /home/dev/Desktop/google-chrome.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Grok Bot\nExec=/usr/local/bin/grok-bot %%U\nIcon=grok-bot\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/grok-bot.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=ChatGPT (Codex)\nExec=/usr/local/bin/chatgpt %%U\nIcon=chatgpt\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/chatgpt.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Claude\nExec=/usr/local/bin/claude-desktop %%U\nIcon=claude-desktop\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/claude.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Hermes\nExec=env ELECTRON_DISABLE_SANDBOX=1 /home/dev/.local/bin/hermes desktop --skip-build\nIcon=/home/dev/.local/share/icons/hicolor/256x256/apps/hermes.png\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/hermes.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Muse\nExec=/usr/local/bin/muse-linux %%U\nIcon=/usr/share/icons/hicolor/512x512/apps/muse-linux.png\nTerminal=false\nCategories=Network;\n' > /home/dev/Desktop/muse.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Antigravity\nExec=/usr/local/bin/antigravity-app %%U\nIcon=antigravity-app\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/antigravity.desktop \
    && printf '[Desktop Entry]\nType=Application\nName=Antigravity IDE\nExec=/usr/local/bin/antigravity-ide %%U\nIcon=/opt/antigravity-ide/resources/app/resources/linux/code.png\nTerminal=false\nCategories=Development;\n' > /home/dev/Desktop/antigravity-ide.desktop \
    && chmod +x /home/dev/Desktop/*.desktop

USER root
COPY docker/supervisord.conf /etc/supervisor/conf.d/vps-stack.conf
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/rclone-mount.sh /usr/local/bin/rclone-mount.sh
COPY docker/audio-server.py /usr/local/bin/audio-server.py
COPY docker/eval-api.py /usr/local/bin/eval-api.py
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/rclone-mount.sh /usr/local/bin/audio-server.py /usr/local/bin/eval-api.py

EXPOSE 6080 5900 9120 8642 6090 8700

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["/usr/bin/supervisord", "-n", "-c", "/etc/supervisor/supervisord.conf"]
