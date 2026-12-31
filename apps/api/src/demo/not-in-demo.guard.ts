import {
  type CanActivate,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";

import { isDemo } from "./demo-config.js";

/** For what the demo turns off: files, passkeys and push. */
@Injectable()
export class NotInDemoGuard implements CanActivate {
  canActivate(): boolean {
    if (isDemo(process.env)) {
      throw new ForbiddenException("disabled_in_demo");
    }
    return true;
  }
}
