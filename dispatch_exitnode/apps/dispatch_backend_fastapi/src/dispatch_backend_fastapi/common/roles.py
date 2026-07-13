from enum import StrEnum


class HumanRole(StrEnum):
    USER = "user"
    ADMIN = "admin"


class MachineRole(StrEnum):
    WEB_FRONTEND = "web_frontend"
    DISPATCH_CONTROL = "dispatch_control"
    TRAFFIC_SERVER = "traffic_server"
    LOKINET_WEBSERVER = "lokinet_webserver"
    DISPATCH_EXIT_AUTH_LMQ = "dispatch_exit_auth_lmq"
    LOKINET = "lokinet"


ROLE_BEHAVIOR_MATRIX: dict[str, list[str]] = {
    HumanRole.USER: [
        "sign_in_with_wallet",
        "view_plan_market",
        "prepare_order",
        "submit_payment",
        "list_own_orders",
        "list_own_subscriptions",
        "view_own_dashboard",
        "rotate_subscription_token",
        "consume_subscription_feed",
    ],
    HumanRole.ADMIN: [
        "sign_in_with_wallet",
        "open_admin_console",
        "manage_plans",
        "manage_exit_nodes",
        "inspect_user_subscriptions",
        "manage_users",
        "inspect_dashboard",
        "inspect_metrics",
    ],
}
