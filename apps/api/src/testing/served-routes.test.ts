import "reflect-metadata";

import { Controller, Get, Module } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { servedRoutes } from "./served-routes.js";

@Controller("nested")
class NestedController {
  @Get(":id")
  one(): void {}
}

@Controller()
class DynamicController {
  @Get("dynamic")
  list(): void {}
}

@Module({ controllers: [NestedController] })
class Leaf {}

class Configured {}

@Module({ imports: [Leaf] })
class Middle {}

@Module({
  imports: [Middle, { module: Configured, controllers: [DynamicController] }],
})
class Root {}

describe("servedRoutes", () => {
  // A route missed here would also be missed by the isolation test.
  it("finds routes in nested and dynamically configured modules", () => {
    expect(servedRoutes(Root)).toEqual(["GET /dynamic", "GET /nested/{id}"]);
  });
});
