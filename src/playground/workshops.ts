import type { Workshop } from './labs/workshop.ts';
import { hosts } from './labs/hosts.ts';
import { hardening } from './labs/hardening.ts';
import { audit } from './labs/audit.ts';
import { cloud } from './labs/cloud.ts';
import { delivery } from './labs/delivery.ts';
import { automation } from './labs/automation.ts';
import { recovery } from './labs/recovery.ts';

export const workshops: Record<string, Workshop> = {
  ...hosts,
  ...hardening,
  ...audit,
  ...cloud,
  ...delivery,
  ...automation,
  ...recovery,
};
