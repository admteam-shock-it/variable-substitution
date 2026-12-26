import { VariableSubstitution } from "../variableSubstitution";
import { expect } from 'chai';

import fs = require('fs');
import os = require('os');
import path = require('path');
import sinon = require("sinon");

const { XmlDomUtility } = require("../operations/xmlDomUtility");

describe("Test variable substitution main", () => {
    const originalEnv = process.env;
    let workspace: string;

    beforeEach(() => {
        workspace = fs.mkdtempSync(path.join(os.tmpdir(), "varsub-"));
    });

    afterEach(() => {
        process.env = originalEnv;
        fs.rmdirSync(workspace, { recursive: true });
    });

    const write = (name: string, content: string | Buffer) => {
        fs.mkdirSync(path.dirname(path.join(workspace, name)), { recursive: true });
        fs.writeFileSync(path.join(workspace, name), content);
    };
    const read = (name: string) => fs.readFileSync(path.join(workspace, name), "utf-8");
    const run = (env: { [name: string]: string }, ...patterns: string[]) => {
        process.env = { ...env, GITHUB_WORKSPACE: workspace };
        new VariableSubstitution().segregateFilesAndSubstitute(patterns);
    };
    const xml = (value: string) => `<configuration><appSettings><add key="K" value="${value}"/></appSettings></configuration>`;

    describe("JSON", () => {
        it("Keeps comments, formatting and other values", () => {
            write("a.json", '{\r\n  // comment\r\n  "Db": { "Pass": "x" }, /* c */\r\n  "big": 12345678901234567890,\r\n}\r\n');
            run({ "Db.Pass": 's3"cret' }, "*.json");
            expect(read("a.json")).to.equal('{\r\n  // comment\r\n  "Db": { "Pass": "s3\\"cret" }, /* c */\r\n  "big": 12345678901234567890,\r\n}\r\n');
        });

        it("Substitutes array items and dotted keys", () => {
            write("a.json", '{"list":[1,{"x.y":2}]}');
            run({ "list.0": "5", "list.1.x.y": "6" }, "*.json");
            expect(read("a.json")).to.equal('{"list":[5,{"x.y":6}]}');
        });

        it("Does not turn an empty variable into 0", () => {
            write("a.json", '{"port":8080}');
            run({ port: "" }, "*.json");
            expect(read("a.json")).to.equal('{"port":""}');
        });

        it("Skips a file shorter than 4 bytes", () => {
            write("a.json", "{}\n");
            write("b.json", '{"k":"x"}');
            run({ k: "2" }, "*.json");
            expect(read("a.json")).to.equal("{}\n");
            expect(read("b.json")).to.equal('{"k":"2"}');
        });

        it("Rejects invalid JSON instead of reading it as YAML", () => {
            let source = path.join(__dirname, "/Resources/Wrong_test.json");
            expect(() => run({ glossary: "x" }, source)).to.throw("Could not parse file");
        });
    });

    describe("YAML", () => {
        it("Keeps comments, value types and quoting", () => {
            write("a.yaml", '# top\nname: "x" # name\nport: 8080\non: yes\n');
            run({ name: "123", port: "9090" }, "*.yaml");
            expect(read("a.yaml")).to.equal('# top\nname: "123" # name\nport: 9090\non: yes\n');
        });

        it("Substitutes list items, numeric keys and null values", () => {
            write("a.yaml", "list:\n  - a: 1\n    8080: x\nempty:\n");
            run({ "list.0.a": "2", "list.0.8080": "y", empty: '{"b":1}' }, "*.yaml");
            expect(read("a.yaml")).to.equal("list:\n  - a: 2\n    8080: y\nempty:\n  b: 1\n");
        });

        it("Changes only the target when the value comes from an alias or a merge key", () => {
            write("a.yaml", "base: &b\n  env: { A: 1, B: 2 }\nalias: *b\nmerge:\n  <<: *b\n  z: 3\n");
            run({ "alias.env.A": "8", "merge.env.A": "9" }, "*.yaml");
            let result = require("yaml").parse(read("a.yaml"), { merge: true });
            expect(result.base).to.deep.equal({ env: { A: 1, B: 2 } });
            expect(result.alias).to.deep.equal({ env: { A: 8, B: 2 } });
            expect(result.merge).to.deep.equal({ env: { A: 9, B: 2 }, z: 3 });
        });

        it("Rejects invalid YAML", () => {
            let source = path.join(__dirname, "/Resources/Wrong_test.yml");
            expect(() => run({ job: "x" }, source)).to.throw("Could not parse file");
        });
    });

    describe("XML", () => {
        it("Keeps the header, comments and line endings", () => {
            let content = (value: string) => '<?xml version="1.0"?>\r\n<!-- top -->\r\n<configuration>\r\n  <!-- <add key="K"/> -->\r\n'
                + `  <appSettings>\r\n    <add key="K" value="${value}"/>\r\n  </appSettings>\r\n</configuration>\r\n<!-- end -->\r\n`;
            write("w.config", content("old"));
            run({ K: "new" }, "*.config");
            expect(read("w.config")).to.equal(content("new"));
        });

        it("Escapes special characters", () => {
            write("w.config", xml("old"));
            run({ K: `a&b<c>"d'` }, "*.config");
            expect(read("w.config")).to.equal(xml("a&amp;b&lt;c&gt;&quot;d'"));
            expect(new XmlDomUtility(read("w.config")).getElementsByTagName("add")[0].attrs.value).to.equal(`a&b<c>"d'`);
        });

        it("Does not escape a value twice", () => {
            write("w.config", xml("old"));
            run({ K: "a&amp;b&#38;c" }, "*.config");
            expect(read("w.config")).to.equal(xml("a&amp;b&#38;c"));
        });

        it("Keeps the bytes of a windows-1250 file", () => {
            let content = (value: string) => Buffer.from(`<!-- \xb3\xf3d\xbf -->${xml(value)}`, "latin1");
            write("w.config", content("old"));
            run({ K: "new" }, "*.config");
            expect(fs.readFileSync(path.join(workspace, "w.config")).equals(content("new"))).to.be.true;
            expect(() => run({ K: "ñ" }, "*.config")).to.throw("only ASCII values");
        });
    });

    describe("Files", () => {
        it("Finds files by an absolute pattern and ignores directories", () => {
            write("c/a.json", '{"k":"x"}');
            write("c/sub/z.txt", "text");
            run({ k: "2" }, path.join(workspace, "c", "*"));
            expect(read("c/a.json")).to.equal('{"k":"2"}');
        });

        it("Fails without writing when a pattern matches no file", () => {
            write("a.json", '{"k":"x"}');
            expect(() => run({ k: "2" }, "*.json", " typo*.json")).to.throw("No file matched with specific pattern: typo*.json");
            expect(read("a.json")).to.equal('{"k":"x"}');
        });
    });

    describe("Variables", () => {
        it("Accepts variables that match in different files", () => {
            write("a.json", '{"Alpha":{"X":"1"}}');
            write("b.yaml", "Beta:\n  X: 1\n");
            write("w.config", xml("1").replace('"K"', '"Smtp.Host"'));
            run({ "Alpha.X": "2", "Beta.X": "2", "Smtp.Host": "2" }, "*.json", "*.yaml", "*.config");
            expect(read("a.json")).to.equal('{"Alpha":{"X":"2"}}');
            expect(read("b.yaml")).to.equal("Beta:\n  X: 2\n");
        });

        it("Ignores variables without a dot", () => {
            write("a.json", '{"k":"x"}');
            run({ k: "2", ComSpec: "cmd", Path: "p", KotMa: "Ale" }, "*.json");
            expect(read("a.json")).to.equal('{"k":"2"}');
        });

        it("Fails without writing when a dotted variable matches no key", () => {
            write("a.json", '{"ConnectionStrings":{"Default":"x"},"k":"x"}');
            expect(() => run({ "ConnectionStrings.Defualt": "y", "connectionstrings.Default": "y", k: "2" }, "*.json"))
                .to.throw("No matching key found in any file for variables: ConnectionStrings.Defualt, connectionstrings.Default");
            expect(read("a.json")).to.equal('{"ConnectionStrings":{"Default":"x"},"k":"x"}');
        });

        it("Does not log values", () => {
            write("a.json", '{"s":"x","n":1,"b":true,"o":null}');
            let log = sinon.spy(console, "log");
            let stdout = sinon.spy(process.stdout, "write");
            try {
                run({ s: "SECRET", n: "SECRET", b: "SECRET", o: "SECRET" }, "*.json");
                expect(JSON.stringify([log.args, stdout.args])).to.contain("Substituting value for key: s").and.not.contain("SECRET");
            }
            finally {
                log.restore();
                stdout.restore();
            }
        });
    });
});
