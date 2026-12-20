// The desktop build independently rejects mismatched channels in build.rs.
export const macAppStore = import.meta.env.VITE_FANGCUN_CHANNEL === "mas";
