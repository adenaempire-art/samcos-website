(function () {
  let csrfToken = "";
  let recoveryReady = false;

  function resetCsrfToken() {
    csrfToken = "";
  }

  async function request(method, url, body, extraHeaders = {}) {
    const headers = { Accept: "application/json", ...extraHeaders };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // Supabase credentials are held in HttpOnly cookies; never read tokens
    // from localStorage or inject browser-managed bearer tokens.

    if (method !== "GET" && method !== "HEAD" && url !== "/api/auth/membership-applications") {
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
            <p id="server-message" class="action-error" role="alert" hidden></p>
            <button class="btn btn-primary btn-wide" type="submit">Sign in</button>
          </form>
          <button class="text-button" id="show-password-recovery">Forgot password?</button>
          <button class="text-button" id="show-invite-form">Activate an invited account</button>
          <form id="server-invite-form" hidden>
            <div class="field"><label for="invite-token">Invitation token</label><input id="invite-token" name="token" autocomplete="one-time-code" required></div>
            <div class="field"><label for="invite-password">Create password (12+ characters)</label><input id="invite-password" name="password" type="password" minlength="12" autocomplete="new-password" required></div>
            <button class="btn btn-outline btn-wide" type="submit">Activate account</button>
          </form>
          <p class="form-note">Authenticator-based multi-factor authentication is optional and is not required to sign in.</p>
        </div>
      </section></div>`;
    document.getElementById("return-to-website").addEventListener("click", () => {
      window.SAMCOSPublicPage();
    });
    document.getElementById("show-password-recovery").addEventListener("click", showPasswordRecovery);
    document.getElementById("server-login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const result = await request("POST", "/api/auth/login", {
          email: form.elements.email.value,
          password: form.elements.password.value,
        });
        recoveryReady = true;
        await continueAfterAuthentication();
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
        const result = await request("POST", "/api/auth/accept-invite", {
          token: form.elements.token.value.trim(),
          password: form.elements.password.value
        });
        form.reset();
        recoveryReady = Boolean(result.recoveryReady);
        showError("Account activated. Verify at least one recovery contact to complete account setup. You may sign in and use the portal while verification is pending.");
      } catch (error) {
        showError(error.message);
      }
    });
  }

  function showPasswordRecovery(initialMessage = "") {
    const app = document.getElementById("app");
    app.innerHTML = `
      <div class="modal-backdrop"><section class="modal" aria-labelledby="password-recovery-heading">
        <div class="modal-header"><h3 id="password-recovery-heading">Recover your password</h3></div>
        <div class="modal-body">
          <p>Use your independently verified email address or phone number.</p>
          <form id="password-recovery-request-form">
            <div class="field"><label for="recovery-channel">Recovery channel</label><select id="recovery-channel" name="channel"><option value="email">Email</option><option value="phone">Phone</option></select></div>
            <div class="field"><label for="recovery-contact">Email address or international phone number</label><input id="recovery-contact" name="contact" autocomplete="email" required></div>
            <button class="btn btn-outline btn-wide" type="submit">Send recovery instructions</button>
          </form>
          <form id="password-recovery-complete-form">
            <div class="field"><label for="recovery-code">SMS recovery code (phone only)</label><input id="recovery-code" name="code" inputmode="numeric" autocomplete="one-time-code"></div>
            <div class="field"><label for="recovery-new-password">New password (12+ characters)</label><input id="recovery-new-password" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
            <button class="btn btn-primary btn-wide" type="submit">Reset password</button>
          </form>
          <p id="password-recovery-message" class="action-error" role="status" ${initialMessage ? "" : "hidden"}>${escapeHtml(initialMessage)}</p>
          <button class="text-button" id="return-to-login">Return to sign in</button>
        </div>
      </section></div>`;
    const requestForm = document.getElementById("password-recovery-request-form");
    const completeForm = document.getElementById("password-recovery-complete-form");
    const channelSelect = requestForm.elements.channel;
    const contactInput = requestForm.elements.contact;
    const message = document.getElementById("password-recovery-message");
    completeForm.hidden = channelSelect.value !== "phone";
    channelSelect.addEventListener("change", () => {
      contactInput.type = channelSelect.value === "email" ? "email" : "tel";
      contactInput.autocomplete = channelSelect.value === "email" ? "email" : "tel";
      completeForm.hidden = channelSelect.value !== "phone";
    });
    requestForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await request("POST", "/api/auth/password-recovery/request", {
          channel: channelSelect.value,
          contact: contactInput.value.trim()
        });
        message.textContent = "If the account is eligible, recovery instructions will be sent.";
        message.hidden = false;
        if (channelSelect.value === "phone") completeForm.hidden = false;
      } catch {
        message.textContent = "If the account is eligible, recovery instructions will be sent.";
        message.hidden = false;
      }
    });
    completeForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await request("POST", "/api/auth/password-recovery/complete", {
          channel: channelSelect.value,
          contact: contactInput.value.trim(),
          code: completeForm.elements.code.value.trim(),
          password: completeForm.elements.password.value
        });
        showLogin();
        showError("Password reset completed. Sign in with your new password.");
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
      }
    });
    document.getElementById("return-to-login").addEventListener("click", showLogin);
  }

  function showPasswordReset(token) {
    const app = document.getElementById("app");
    app.innerHTML = `<div class="modal-backdrop"><section class="modal" aria-labelledby="password-reset-heading">
      <div class="modal-header"><h3 id="password-reset-heading">Choose a new password</h3></div>
      <div class="modal-body"><form id="password-reset-form">
        <div class="field"><label for="password-reset-new">New password (12+ characters)</label><input id="password-reset-new" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
        <p id="password-reset-message" class="action-error" role="alert" hidden></p>
        <button class="btn btn-primary btn-wide" type="submit">Reset password</button>
      </form></div>
    </section></div>`;
    document.getElementById("password-reset-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const message = document.getElementById("password-reset-message");
      try {
        await request("POST", "/api/auth/password-recovery/complete", {
          token,
          password: form.elements.password.value
        });
        showLogin();
        showError("Password reset completed. Sign in with your new password.");
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
      }
    });
  }

  function showSupabasePasswordReset(accessToken) {
    const app = document.getElementById("app");
    app.innerHTML = `<div class="modal-backdrop"><section class="modal" aria-labelledby="password-reset-heading">
      <div class="modal-header"><h3 id="password-reset-heading">Choose a new password</h3></div>
      <div class="modal-body"><form id="supabase-password-reset-form">
        <div class="field"><label for="supabase-password-reset-new">New password (12+ characters)</label><input id="supabase-password-reset-new" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
        <p id="supabase-password-reset-message" class="action-error" role="alert" hidden></p>
        <button class="btn btn-primary btn-wide" type="submit">Reset password</button>
      </form></div>
    </section></div>`;

    document.getElementById("supabase-password-reset-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      const message = document.getElementById("supabase-password-reset-message");
      button.disabled = true;
      message.hidden = true;

      try {
        await request("POST", "/api/auth/password-reset/complete", {
          accessToken,
          password: form.elements.password.value
        });
        showLogin();
        showError("Password reset completed. Sign in with your new password.");
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }

  async function continueAfterAuthentication() {
    // Successful email/password authentication is sufficient.
    // Keep the portal's normal authentication and access checks.
    await request("GET", "/api/me/portal");
    await window.SAMCOSServerPortal.load();
  }

  function showMfaChallenge(factorId, challengeId, isSetup, secret = "") {
    const app = document.getElementById("app");
    app.innerHTML = `
      <div class="modal-backdrop"><section class="modal" aria-labelledby="mfa-heading">
        <div class="modal-header"><h3 id="mfa-heading">${isSetup ? "Set up staff authenticator" : "Verify staff authenticator"}</h3></div>
        <div class="modal-body">
          ${isSetup
            ? '<p>Add this SAMCOS account to an authenticator app, then enter its current six-digit code.</p><p><strong>Setup key:</strong></p><p><code id="mfa-setup-secret"></code></p><p class="form-note">Store this key securely. It will not be shown again. Staff access stays blocked until verification succeeds.</p>'
            : '<p>Enter the current six-digit code from your authenticator app to continue to the staff portal.</p>'}
          <form id="mfa-confirm-form">
            <div class="field"><label for="mfa-confirm-code">Authenticator code</label><input id="mfa-confirm-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></div>
            <p id="server-message" class="action-error" role="alert" hidden></p>
            <button class="btn btn-primary btn-wide" type="submit">Verify and continue</button>
          </form>
        </div>
      </section></div>`;

    if (isSetup) {
      document.getElementById("mfa-setup-secret").textContent = secret;
    }

    document.getElementById("mfa-confirm-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        await request("POST", "/api/auth/mfa/confirm", {
          factorId,
          challengeId,
          code: form.elements.code.value.trim()
        });
        await window.SAMCOSServerPortal.load();
      } catch (error) {
        showError(error.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  async function setupMfa() {
    const setup = await request("POST", "/api/auth/mfa/setup", {});
    showMfaChallenge(setup.factorId, setup.challengeId, true, setup.secret);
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
    const recoveryParams = new URLSearchParams(window.location.hash.slice(1));
    if (recoveryParams.get("type") === "recovery") {
      const accessToken = recoveryParams.get("access_token") || "";
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      if (accessToken) {
        showSupabasePasswordReset(accessToken);
      } else {
        showLogin();
        showError("The password reset link is incomplete or expired. Request a new link.");
      }
      return;
    }

    const passwordTokenMatch = window.location.hash.match(/^#passwordResetToken=(.+)$/);
    if (passwordTokenMatch) {
      const token = passwordTokenMatch[1];
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      showPasswordReset(token);
      return;
    }
    const contactTokenMatch = window.location.hash.match(/^#contactToken=(.+)$/);
    if (contactTokenMatch) {
      const token = contactTokenMatch[1];
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      try {
        const result = await request("POST", "/api/auth/contact-verification/complete", { token });
        recoveryReady = Boolean(result.recoveryReady);
        showLogin();
        showError("Email verified. You can now sign in; account setup is complete.");
      } catch (error) {
        showLogin();
        showError(error.message);
      }
      return;
    }
    try {
      await request("GET", "/api/auth/session");
      recoveryReady = true;
    } catch (error) {
      if (
        error.message !== "Please sign in." &&
        error.message !== "Session expired. Please sign in again."
      ) {
        console.warn("SAMCOS API is unavailable; public pages remain available.", error.message);
      }
      window.SAMCOSPublicPage();
      return;
    }

    try {
      await continueAfterAuthentication();
    } catch (error) {
      console.error("SAMCOS authenticated portal initialisation failed:", error.message);
      showLogin();
      showError(error.message || "Your portal could not be loaded. Please try again.");
    }
  }

  window.SAMCOSAuth = {
    request,
    showLogin,
    showPasswordRecovery,
    setupMfa,
    submitMembership,
    bootstrap,
    showError,
    escapeHtml,
    resetCsrfToken,
    get recoveryReady() { return recoveryReady; },
    set recoveryReady(value) { recoveryReady = Boolean(value); },
    pendingPhoneChallengeId: ""
  };
})();
