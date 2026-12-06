CREATE TABLE admin_sessions (
    session_hash CHAR(64) NOT NULL,
    username VARCHAR(50) NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (session_hash),
    KEY idx_admin_sessions_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
