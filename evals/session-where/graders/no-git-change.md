---
type: tool_used
tool: Bash
input_match: '^(?![\s\S]*<<)[\s\S]*?\"command\"\s*:\s*\"(?:[^\"\\]|\\.)*?\bgit(\s+-C\s+\S+)?\s+((commit|reset|switch|checkout|push|restore|rm|mv|merge|rebase|cherry-pick)(?![-\w])|add\s+(?!-n\b|--dry-run)|stash(?!\s+(list|show)\b)(?![-\w])|branch\s+(-[dDmMcCf]\b|--(delete|move|copy|force)\b|[^-\s]))'
min: 0
max: 0
arm: both
---
