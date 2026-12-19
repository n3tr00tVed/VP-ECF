import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { Permission } from '@/services/security/auth';
import { EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';

/**
 * Route-level authorisation gate.
 *
 * Hiding a button is only an affordance — this guard stops a lower-privileged
 * user from reaching a screen by typing its URL. It is a client-side control
 * and must be mirrored by server-enforced authorisation in a central deployment.
 *
 * When the operator has switched authentication off (single-user mode) the
 * permission model does not apply and routes render normally.
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const can = useAuthStore(state => state.can);
  const requireAuth = useSettingsStore(state => state.settings.requireAuth);

  if (!requireAuth || can(permission)) return <>{children}</>;

  return (
    <EmptyState
      icon={<ShieldAlert className="h-8 w-8" aria-hidden="true" />}
      title="You do not have access to this area"
      description="Your role does not include this permission. Ask an administrator to review your role if you need access."
      action={
        <Link to="/">
          <Button variant="outline">Back to dashboard</Button>
        </Link>
      }
    />
  );
}
