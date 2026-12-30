import { resolveSafely } from './shared/resolver.mjs';
import { createConfluence, type ConfluenceDeps } from './integration';
import { requireLicense, type AppLicense } from './license';
import { createService, UserError } from './service';

type ResolverRequest = { context?: unknown; payload?: unknown } | null | undefined;

export function registerResolvers({
  Resolver,
  api,
  route,
  appContext,
  now,
  timer,
}: ConfluenceDeps & {
  Resolver: typeof import('@forge/resolver').default;
  appContext(): AppLicense;
  /** The clock and timer a chart's read limits run on; the system's unless given. */
  now?: () => number;
  timer?: Parameters<typeof createService>[0]['timer'];
}) {
  const service = createService({ confluence: createConfluence({ api, route }), now, timer });
  const resolver = new Resolver();
  const licensed =
    <T>(run: (request: ResolverRequest) => Promise<T>) =>
    (request: ResolverRequest) =>
      resolveSafely(
        () => {
          requireLicense(appContext());
          return run(request);
        },
        (error) => error instanceof UserError,
      );
  // The macro's chart, from the settings saved in the page (the resolver context, not the payload).
  resolver.define(
    'chart',
    licensed((request) => service.chart(request?.context, request?.payload)),
  );
  // The config dialog's fields for the database the editor names.
  resolver.define(
    'fields',
    licensed((request) => service.fields(request?.context, request?.payload)),
  );
  // The config dialog's databases whose names match what the editor typed.
  resolver.define(
    'databases',
    licensed((request) => service.databases(request?.context, request?.payload)),
  );
  return resolver.getDefinitions();
}
