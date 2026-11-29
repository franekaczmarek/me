import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Each app keeps its code in components/<app>, lib/<app> and app/(app)/<app>. An app must not
// import another app's code; shared code lives in components/*.tsx and lib/*.ts.
const APPS = ["tasks", "life", "budget"];

const appBoundaries = APPS.map((app) => ({
  files: [`components/${app}/**`, `lib/${app}/**`, `app/(app)/${app}/**`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: APPS.filter((other) => other !== app).map((other) => ({
          group: [`@/components/${other}/**`, `@/lib/${other}/**`, `@/app/(app)/${other}/**`],
          message: `The ${app} app must not import the ${other} app's code: move what both need to shared code.`,
        })),
      },
    ],
  },
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...appBoundaries,
  // Shared code must not depend on any app.
  {
    files: ["components/*.tsx", "lib/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: APPS.flatMap((app) => [`@/components/${app}/**`, `@/lib/${app}/**`]),
              message: "Shared code must not depend on an app.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
