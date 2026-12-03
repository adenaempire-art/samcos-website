(function () {
  let csrfToken = "";

  async function request(method, url, body, extraHeaders = {}) {
    const headers = { Accept: "application/json", ...extraHeaders };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && method !== "HEAD") {
      if (!csrfToken) {
        const tokenResult = await fetch("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
        if (!tokenResult.ok) throw new Error("Could not establish a secure session. Open the site through its server address.");
        csrfToken = (await tokenResult.json()).csrfToken;
      }
      headers["X-CSRF-Token"] = csrfToken;
    }
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
    return payload;
  }

  function showError(message) {
    const box = document.getElementById("server-message");
    if (box) {
      box.textContent = message;
      box.hidden = false;
    }
  }

  function showLogin() {
    const app = document.getElementById("app");
    app.innerHTML = `
      <div class="modal-backdrop"><section class="modal" aria-labelledby="server-login-heading">
        <div class="modal-header"><h3 id="server-login-heading">Secure member & staff sign in</h3><button class="modal-close" id="return-to-website" aria-label="Return to website">×</button></div>
        <div class="modal-body">
          <form id="server-login-form">
            <div class="field"><label for="auth-email">Email address</label><input id="auth-email" name="email" type="email" autocomplete="username" required></div>
            <div class="field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="auth-code">Authenticator code (staff accounts)</label><input id="auth-code" name="mfaCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></div>
            <p id="server-message" class="action-error" role="alert" hidden></p>
            <button class="btn btn-primary btn-wide" type="submit">Sign in</button>
          </form>
          <button class="text-button" id="show-invite-form">Activate an invited account</button>
          <form id="server-invite-form" hidden>
            <div class="field"><label for="invite-token">Invitation token</label><input id="invite-token" name="token" autocomplete="one-time-code" required></div>
            <div class="field"><label for="invite-password">Create password (12+ characters)</label><input id="invite-password" name="password" type="password" minlength="12" autocomplete="new-password" required></div>
            <button class="btn btn-outline btn-wide" type="submit">Activate account</button>
          </form>
          <p class="form-note">Administrator accounts require a verified authenticator code. No demo credentials are accepted.</p>
        </div>
      </section></div>`;
    document.getElementById("return-to-website").addEventListener("click", () => {
      window.SAMCOSPublicPage();
    });
    document.getElementById("server-login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const result = await request("POST", "/api/auth/login", {
          email: form.elements.email.value,
          password: form.elements.password.value,
          mfaCode: form.elements.mfaCode.value
        });
        if (result.mfaSetupRequired) await setupMfa();
        else await window.SAMCOSServerPortal.load();
      } catch (error) {
        showError(error.message);
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("show-invite-form").addEventListener("click", () => {
      const form = document.getElementById("server-invite-form");
      form.hidden = !form.hidden;
    });
    document.getElementById("server-invite-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await request("POST", "/api/auth/accept-invite", {
          token: form.elements.token.value.trim(),
          password: form.elements.password.value
        });
        form.reset();
        showError("Account activated. Sign in with your email and new password.");
      } catch (error) {
        showError(error.message);
      }
    });
  }

  async function setupMfa() {
    const setup = await request("POST", "/api/auth/mfa/setup", {});
    const app = document.getElementById("app");
    app.innerHTML = `<div class="modal-backdrop"><section class="modal"><div class="modal-header"><h3>Secure staff account with MFA</h3></div><div class="modal-body">
      <p>Add this SAMCOS account to an authenticator app, then enter its current six-digit code.</p>
      <p><strong>Setup key (show once):</strong><br><code>${escapeHtml(setup.secret)}</code></p>
      <p class="form-note">Store the setup key securely. Do not send it to anyone. Staff access remains blocked until verification succeeds.</p>
      <form id="mfa-confirm-form"><div class="field"><label for="mfa-confirm-code">Authenticator code</label><input id="mfa-confirm-code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></div><p id="server-message" class="action-error" role="alert" hidden></p><button class="btn btn-primary btn-wide" type="submit">Verify MFA and continue</button></form>
    </div></section></div>`;
    document.getElementById("mfa-confirm-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await request("POST", "/api/auth/mfa/confirm", { code: event.currentTarget.elements.code.value });
        await window.SAMCOSServerPortal.load();
      } catch (error) {
        showError(error.message);
      }
    });
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  async function submitMembership(data) {
    return request("POST", "/api/auth/membership-applications", data);
  }

  async function bootstrap() {
    if (window.SAMCOS_PREVIEW_MODE) return;
    try {
      const session = await request("GET", "/api/auth/session");
      if (session.mfaSetupRequired) return setupMfa();
      await window.SAMCOSServerPortal.load();
    } catch (error) {
      if (error.message !== "Please sign in." && error.message !== "Session expired. Please sign in again.") {
        console.warn("SAMCOS API is unavailable; public pages remain available.", error.message);
      }
      window.SAMCOSPublicPage();
    }
  }

  window.SAMCOSAuth = { request, showLogin, setupMfa, submitMembership, bootstrap, showError, escapeHtml };
})();
