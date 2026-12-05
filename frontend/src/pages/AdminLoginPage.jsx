import { useState } from "react";
import { loginAdmin } from "../services/adminAuthService";
import Icon from "../components/Icon";

function AdminLoginPage({ onLogin }) {
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    async function handleSubmit(event) {
        event.preventDefault();
        setError("");
        if (!username.trim() || !password) {
            setError("Enter your username and password.");
            return;
        }
        setSubmitting(true);
        try {
            const result = await loginAdmin(username.trim(), password);
            setPassword("");
            onLogin(result.admin);
        } catch (loginError) {
            setError(loginError.message);
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <main className="admin-auth-shell">
            <div className="admin-login-card">
                <a className="admin-brand" href="/" aria-label="Moon Kofi home"><img src="/Logo.png" alt="Moon Kofi" /></a>
                <p className="admin-eyebrow">OWNER PORTAL</p>
                <h1>Welcome back</h1>
                <p className="admin-subtitle">Sign in to manage your Moon Kofi store.</p>
                <form onSubmit={handleSubmit}>
                    <label htmlFor="admin-username">Username</label>
                    <input id="admin-username" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} maxLength={100} required />
                    <label htmlFor="admin-password">Password</label>
                    <div className="admin-password-field">
                        <input id="admin-password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={256} required />
                        <button type="button" onClick={() => setShowPassword(value => !value)} aria-pressed={showPassword} aria-label={showPassword ? "Hide password" : "Show password"}>
                            {showPassword ? "Hide" : "Show"}
                        </button>
                    </div>
                    {error && <p className="admin-form-error" role="alert">{error}</p>}
                    <button className="admin-submit" type="submit" disabled={submitting}>{submitting ? "Signing in…" : "Sign in"}</button>
                </form>
                <a className="admin-back-link" href="/"><Icon name="arrowLeft" /> Back to the customer menu</a>
            </div>
        </main>
    );
}

export default AdminLoginPage;
