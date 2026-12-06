import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type RelayDatabaseMode = "shared-database" | "stage-branch";

export function relayDatabaseMode(stage: string): RelayDatabaseMode {
  return stage === "prod" ? "shared-database" : "stage-branch";
}

const DEFAULT_PLANETSCALE_DATABASE_NAME = "portal-relay";
const DEFAULT_PLANETSCALE_REGION = "us-east";
const DEFAULT_PLANETSCALE_CLUSTER_SIZE = "PS_5";
const DEFAULT_PLANETSCALE_ARCH = "arm" as const;
const DEFAULT_PLANETSCALE_REPLICAS = 0;
const DEFAULT_HYPERDRIVE_ORIGIN_CONNECTION_LIMIT = 20;

const PlanetscaleArch = Schema.Literals(["arm", "x86"]);

const NonNegativeInt = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
);
const PositiveInt = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt(), Schema.isGreaterThan(0)),
);

const optionalNonEmptyString = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Config.map(
      Option.flatMap((value) => {
        const trimmed = value.trim();
        return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
      }),
    ),
  );

export function workerPlacementRegionForDatabaseRegion(regionSlug: string): string {
  switch (regionSlug.trim().toLowerCase()) {
    case "us-east":
      return "aws:us-east-1";
    case "aws-us-east-2":
      return "aws:us-east-2";
    case "us-west":
      return "aws:us-west-2";
    case "eu-west":
      return "aws:eu-west-1";
    case "aws-eu-central-1":
      return "aws:eu-central-1";
    case "ap-northeast":
      return "aws:ap-northeast-1";
    case "aws-ap-southeast-1":
      return "aws:ap-southeast-1";
    default:
      return regionSlug.startsWith("aws-") ? `aws:${regionSlug.slice(4)}` : "aws:us-east-1";
  }
}

export const relayDatabaseConfig = Effect.gen(function* () {
  const name = Option.getOrElse(
    yield* optionalNonEmptyString("PLANETSCALE_DATABASE_NAME"),
    () => DEFAULT_PLANETSCALE_DATABASE_NAME,
  );
  const regionSlug = Option.getOrElse(
    yield* optionalNonEmptyString("PLANETSCALE_REGION"),
    () => DEFAULT_PLANETSCALE_REGION,
  );
  const clusterSize = Option.getOrElse(
    yield* optionalNonEmptyString("PLANETSCALE_CLUSTER_SIZE"),
    () => DEFAULT_PLANETSCALE_CLUSTER_SIZE,
  );
  const arch = yield* Config.schema(PlanetscaleArch, "PLANETSCALE_ARCH").pipe(
    Config.withDefault(DEFAULT_PLANETSCALE_ARCH),
  );
  const replicas = yield* Config.schema(NonNegativeInt, "PLANETSCALE_REPLICAS").pipe(
    Config.withDefault(DEFAULT_PLANETSCALE_REPLICAS),
  );
  const originConnectionLimit = yield* Config.schema(
    PositiveInt,
    "RELAY_HYPERDRIVE_CONNECTION_LIMIT",
  ).pipe(Config.withDefault(DEFAULT_HYPERDRIVE_ORIGIN_CONNECTION_LIMIT));
  const placementRegion = Option.getOrElse(
    yield* optionalNonEmptyString("RELAY_WORKER_PLACEMENT_REGION"),
    () => workerPlacementRegionForDatabaseRegion(regionSlug),
  );

  return {
    name,
    regionSlug,
    clusterSize,
    arch,
    replicas,
    originConnectionLimit,
    placementRegion,
  } as const;
});
