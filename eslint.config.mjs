import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message:
            "dangerouslySetInnerHTML is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector: "MemberExpression[property.name='innerHTML']",
          message:
            "Direct innerHTML access/assignment is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector: "MemberExpression[property.name='outerHTML']",
          message:
            "Direct outerHTML access/assignment is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector: "MemberExpression[property.name='insertAdjacentHTML']",
          message:
            "insertAdjacentHTML is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector:
            "CallExpression[callee.object.name='document'][callee.property.name='write']",
          message:
            "document.write is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector:
            "CallExpression[callee.object.name='document'][callee.property.name='writeln']",
          message:
            "document.writeln is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector: "NewExpression[callee.name='Function']",
          message:
            "new Function is forbidden in CrisisSense (XSS policy).",
        },
        {
          selector: "CallExpression[callee.name='Function']",
          message:
            "Function() constructor is forbidden in CrisisSense (XSS policy).",
        },
      ],
    },
  },
  {
    ignores: [".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts"],
  },
];

export default eslintConfig;
