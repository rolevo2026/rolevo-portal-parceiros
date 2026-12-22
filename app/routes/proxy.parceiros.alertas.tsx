import type { ActionFunctionArgs } from "react-router";
import { alertsAction } from "../portal/actions.server";
import { portalDeps } from "../portal/deps.server";
import { methodNotAllowed } from "../portal/portal.server";

export const loader = async () => methodNotAllowed();
export const action = async ({ request }: ActionFunctionArgs) => alertsAction(request, portalDeps());
