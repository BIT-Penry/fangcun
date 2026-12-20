//! Restrictions for the local, sandboxed preflight target only.
pub(crate) const IDENTIFIER: &str = "com.fangcun.mas-preflight";

// Manual translation uses the same preferences IPC for its engine and PDF settings.
pub(crate) fn check_preferences(enabled: bool, trigger_mode: &str) -> Result<(), String> {
    if enabled || trigger_mode != "pill" {
        return Err("商店预检版不支持跨应用划词，请粘贴文本翻译。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manual_engine_changes_cannot_start_selection_monitoring() {
        assert!(check_preferences(false, "pill").is_ok());
        assert!(check_preferences(false, "instant").is_err());
        assert!(check_preferences(true, "pill").is_err());
        assert!(check_preferences(true, "instant").is_err());
        assert!(check_preferences(false, "").is_err());
    }

    #[test]
    fn generated_config_is_isolated_and_has_no_updater() {
        let context = crate::app_context();
        let config = context.config();
        assert_eq!(config.identifier, IDENTIFIER);
        assert_ne!(IDENTIFIER, "com.fangcun.app");
        assert!(!config.plugins.0.contains_key("updater"));
        let capabilities = serde_json::to_value(&config.app.security.capabilities).unwrap();
        assert_eq!(
            capabilities,
            serde_json::json!(["default", "translation-window"])
        );
    }
}
