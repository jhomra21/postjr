UPDATE workspace
SET name = (
  SELECT substr(
    CASE WHEN trim(u.name) = '' THEN substr(u.email, 1, instr(u.email, '@') - 1) ELSE trim(u.name) END,
    1,
    MIN(100, instr((CASE WHEN trim(u.name) = '' THEN substr(u.email, 1, instr(u.email, '@') - 1) ELSE trim(u.name) END) || ' ', ' ') - 1)
  ) || char(39) || 's workspace'
  FROM workspace_member m
  JOIN "user" u ON u.id = m.user_id
  WHERE m.workspace_id = workspace.id AND m.role = 'owner'
)
WHERE name = 'Personal'
  AND EXISTS (SELECT 1 FROM workspace_member m WHERE m.workspace_id = workspace.id AND m.role = 'owner');
