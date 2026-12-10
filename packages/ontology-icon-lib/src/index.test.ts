import { OntologyService } from "@telicent-oss/ontologyservice";
import { findByClassUri, iconStyleFor, iconStyleForType, init, name, version } from "./index";

const spies = {
  console: {
    warn: jest.spyOn(console, "warn").mockImplementation(() => undefined),
  },
};

test("name, version", () => {
  expect(name).toMatchInlineSnapshot(`"@telicent-oss/ontology-icon-lib"`);
  expect(version).toBeDefined();
});

jest.mock("@telicent-oss/ontologyservice", () => {
  const actual = jest.requireActual("@telicent-oss/ontologyservice");

  // Extending the actual OntologyService class
  class MockOntologyService extends actual.OntologyService {
    getInheritedStyles = jest.fn(() =>
      Promise.resolve({
        ["http://example.com#term"]: {
          defaultStyles: {
            dark: {
              backgroundColor: "<backgroundColor>",
              color: "<color>",
            },
          },
          defaultIcons: {
            faIcon: "<faIcon>",
            faUnicode: "<faUnicode>",
          },
        },
        ["http://example.com#noIcon"]: {
          defaultStyles: {
            dark: { backgroundColor: "<backgroundColor>", color: "<color>" },
          },
          defaultIcons: { faIcon: "", faUnicode: "" },
        },
      })
    );
  }

  return {
    OntologyService: MockOntologyService,
  };
});

describe("OntologyService Module", () => {
  let ontologyService: OntologyService;

  beforeEach(async () => {
    ontologyService = new OntologyService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(() => {
    expect(spies.console.warn.mock.calls).toMatchInlineSnapshot(`[]`);
  });

  it("Fails to finds icon by class URI, if not init'd", async () => {
    expect(() =>
      iconStyleForType("http://domain.com#test")
    ).toMatchInlineSnapshot(`[Function]`);
  });

  it("inits incorrectly", async () => {
    const instance = new (class Unknown {})() as unknown as OntologyService;
    await expect(init(Promise.resolve(instance))).rejects
      .toThrowErrorMatchingInlineSnapshot(`
      "
            Expected moduleOntologyService instance of OntologyService with getStyles()
            instead got "{}"
            (object)"
    `);
  });

  it("inits", async () => {
    expect(await init(Promise.resolve(ontologyService))).toBeDefined();
  });

  it("Fails to finds icon by class URI, if URI doesn't contain hash or urlsegment", async () => {
    expect(() => iconStyleForType("testUri")).toMatchInlineSnapshot(`[Function]`);
  });

  it("finds icon by class URI", async () => {
    await init(Promise.resolve(ontologyService));

    const result = iconStyleForType("http://example.com#term");
    expect(result).toMatchInlineSnapshot(`
      {
        "alt": "term",
        "backgroundColor": "<backgroundColor>",
        "classUri": "http://example.com#term",
        "color": "<color>",
        "faIcon": "<faIcon>",
        "faUnicode": "<faUnicode>",
        "iconFallbackText": "T",
        "shape": undefined,
      }
    `);
  });
  it("does not find icon by class URI, so creates a stub", async () => {
    await init(Promise.resolve(ontologyService));

    const result = iconStyleForType("http://example.com#does-not-exist");
    expect(result).toMatchInlineSnapshot(`
      {
        "alt": "does-not-exist",
        "backgroundColor": "#121212",
        "classUri": "http://example.com#does-not-exist",
        "color": "#DDDDDD",
        "iconFallbackText": "DNE",
      }
    `);
  });

  it("keeps findByClassUri as an alias of iconStyleForType", () => {
    expect(findByClassUri).toBe(iconStyleForType);
  });

  describe("iconStyleFor", () => {
    beforeEach(async () => {
      await init(Promise.resolve(ontologyService));
    });

    it("picks a later type when the first has no icon", () => {
      const result = iconStyleFor([
        "http://example.com#does-not-exist",
        "http://example.com#term",
      ]);
      expect(result).toMatchObject({
        classUri: "http://example.com#term",
        faIcon: "<faIcon>",
      });
    });

    it("picks the first type when it has an icon", () => {
      const result = iconStyleFor([
        "http://example.com#term",
        "http://example.com#does-not-exist",
      ]);
      expect(result.classUri).toBe("http://example.com#term");
    });

    it("skips a styled type whose icon is empty", () => {
      const result = iconStyleFor([
        "http://example.com#noIcon",
        "http://example.com#term",
      ]);
      expect(result.classUri).toBe("http://example.com#term");
    });

    it("falls back to the first type's initials when no type has an icon", () => {
      const result = iconStyleFor([
        "http://example.com#does-not-exist",
        "http://example.com#noIcon",
      ]);
      expect(result).toMatchObject({
        classUri: "http://example.com#does-not-exist",
        iconFallbackText: "DNE",
      });
      expect(result.faIcon).toBeUndefined();
    });

    it("returns the unknown style for an empty list", () => {
      expect(iconStyleFor([])).toMatchObject({
        classUri: "Unknown",
        iconFallbackText: "?",
      });
    });
  });
});
