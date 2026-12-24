"""Small AST-based permission smoke test; does not connect to MongoDB."""
import ast
from pathlib import Path

MAIN = Path(__file__).resolve().parents[1] / "backend" / "main.py"
source = MAIN.read_text(encoding="utf-8")
tree = ast.parse(source)

class HTTPException(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code
        self.detail = detail

namespace = {"HTTPException": HTTPException}
wanted = {
    "DEFAULT_STAFF_PERMISSIONS", "ALL_PERMISSIONS", "PERMISSION_PARENT",
    "LEGACY_MANAGE_TO_ACTIONS", "_bind_permission_parent", "normalize_permissions",
    "has_permission", "_assert_delegated_target", "_validate_delegated_permissions",
}
for node in tree.body:
    if isinstance(node, (ast.Assign, ast.FunctionDef)) and (
        getattr(node, "name", "") in wanted
        or isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id in wanted for target in node.targets
        )
    ):
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(MAIN), "exec"), namespace)
for node in tree.body:
    if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name) and node.value.func.id == "_bind_permission_parent":
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(MAIN), "exec"), namespace)

normalize = namespace["normalize_permissions"]
assert normalize({"view_reports": False, "view_revenue": True})["view_revenue"] is False
assert normalize({"view_staff": True, "staff_create": True})["staff_create"] is True
assert normalize({})["view_qr_pin"] is False
assert normalize({})["view_dashboard_financials"] is False
assert normalize({})["view_happy_hours"] is False
assert normalize({})["view_live_tv"] is False
assert normalize({"view_happy_hours": True, "happy_hours_create": True})["happy_hours_create"] is True
assert normalize({"view_live_tv": True, "live_tv_rotate_link": True})["live_tv_rotate_link"] is True
assert normalize({"view_live_tv": False, "live_tv_delete": True})["live_tv_delete"] is False
assert normalize({"manage_ps5": True})["tables_create"] is True
assert normalize({"manage_ps5": True})["bookings_create"] is True
assert normalize({"manage_food_orders": True})["kitchen_approve_orders"] is True

manager = {
    "id": "manager", "role": "staff",
    "permissions": {"view_staff": True, "staff_assign_permissions": True, "view_tables": True, "tables_create": True},
}
try:
    namespace["_validate_delegated_permissions"](manager, {"view_tables": True, "tables_create": True, "view_revenue": True})
except HTTPException as exc:
    assert exc.status_code == 403
else:
    raise AssertionError("Delegated over-grant was not blocked")

for target in (
    {"id": "admin", "role": "admin"},
    {"id": "peer", "role": "staff", "permissions": {"view_staff": True}, "staff_management_level": 1},
):
    try:
        namespace["_assert_delegated_target"](manager, target)
    except HTTPException as exc:
        assert exc.status_code == 403
    else:
        raise AssertionError("Protected target was not blocked")

print("Permission model smoke tests passed")
