import core = require('@actions/core');

import { EnvTreeUtility, getVariableMap } from "./operations/envVariableUtility";
import { JsonSubstitution, ValueChange } from './operations/jsonVariableSubstitutionUtility';
import { XmlDomUtility } from "./operations/xmlDomUtility";
import { XmlSubstitution } from './operations/xmlVariableSubstitution';
import { findfiles } from "./operations/utility";

import fs = require('fs');
import path = require('path');
import jsonc = require('jsonc-parser');
import yaml = require('yaml');
import fileEncoding = require('./operations/fileEncodingUtility');

export class VariableSubstitution {
    async run() {
        let filesInput = core.getInput("files", { required: true });
        let files = filesInput.split(",").filter(file => file.trim());
        if(files.length > 0){
            this.segregateFilesAndSubstitute(files);
        }
        else {
            throw Error('File Tranformation is not enabled. Please provide JSON/XML or YAML target files for variable substitution.');
        }
    }
    
    segregateFilesAndSubstitute(files: string[]) {
        let missingFiles: string[] = [];
        let substitutedVariables = new Set<string>();
        // Files are written only after all of them are processed and validated.
        let updatedFiles: { file: string, content: Buffer }[] = [];
        for(let file of files){
            let matchedFiles = findfiles(file.trim());
            if(matchedFiles.length == 0) {
                missingFiles.push(file.trim());
                continue;
            }
            for(let file of matchedFiles) {
                let fileBuffer: Buffer = fs.readFileSync(file);
                let fileEncodeType = fileEncoding.detectFileEncoding(file, fileBuffer);
                let fileContent: string = fileBuffer.toString(fileEncodeType.encoding);
                if(fileEncodeType.withBOM) {
                    fileContent = fileContent.slice(1);
                }
                let updatedContent: string = null;
                let fileVariables: string[] = [];
                this.parseException = "";
                if(this.isJson(file, fileContent)) {
                    console.log("Applying variable substitution on JSON file: " + file);
                    let changes = this.substituteObject(this.fileContentCache.get(file));
                    if(changes.length > 0) {
                        fileVariables = changes.map(change => change.path.join('.'));
                        updatedContent = changes.reduce(
                            (content, change) => jsonc.applyEdits(content, jsonc.modify(content, change.path, change.value, {})),
                            fileContent
                        );
                    }
                }
                else if(this.isXml(file, fileContent)) {
                    console.log("Applying variable substitution on XML file: " + file);   
                    let xmlDomUtilityInstance: XmlDomUtility = this.fileContentCache.get(file);
                    let xmlSubstitution = new XmlSubstitution(xmlDomUtilityInstance);
                    if(xmlSubstitution.substituteXmlVariables()) {
                        let xmlDocument = xmlDomUtilityInstance.getXmlDom();
                        this.replaceEscapeXMLCharacters(xmlDocument);
                        updatedContent = xmlDomUtilityInstance.getContentWithHeader(xmlDocument);
                        for(let replacableTokenValue in xmlSubstitution.replacableTokenValues) {
                            core.debug('Substituting original value in place of temp_name: ' + replacableTokenValue);
                            updatedContent = updatedContent.split(replacableTokenValue).join(xmlSubstitution.replacableTokenValues[replacableTokenValue]);
                        }
                        fileVariables = Array.from(xmlSubstitution.substitutedVariables);
                    }
                }                
                else if(this.isYaml(file, fileContent)) {
                    console.log("Applying variable substitution on YAML file: " + file);
                    let yamlDocument = this.fileContentCache.get(file);
                    let yamlObject = yamlDocument.toJS();
                    let changes = this.substituteObject(yamlObject);
                    if(changes.length > 0) {
                        fileVariables = changes.map(change => change.path.join('.'));
                        for(let change of changes) {
                            this.setYamlValue(yamlDocument, yamlObject, change);
                        }
                        updatedContent = yamlDocument.toString({ lineWidth: 0 });
                    }
                }
                else {
                    throw new Error("Could not parse file: " + file + "\n" + this.parseException);
                }

                if(updatedContent === null) {
                    console.log('Skipped updating file: ' + file);
                    continue;
                }
                if(fileEncodeType.encoding == 'latin1' && fileVariables.some(name => /[^\x00-\x7f]/.test(process.env[name]))) {
                    throw new Error(`File ${file} is not saved as UTF-8 or UTF-16LE, so only ASCII values can be substituted in it.`);
                }
                fileVariables.forEach(name => substitutedVariables.add(name));
                updatedFiles.push({
                    file,
                    content: Buffer.from((fileEncodeType.withBOM ? '\uFEFF' : '') + updatedContent, fileEncodeType.encoding as BufferEncoding)
                });
            }
        }

        if(missingFiles.length > 0) {
            throw new Error('No file matched with specific pattern: ' + missingFiles.join(', '));
        }
        let unmatchedVariables = Array.from(getVariableMap().keys()).filter(name => name.includes('.') && !substitutedVariables.has(name));
        if(unmatchedVariables.length > 0) {
            throw new Error('No matching key found in any file for variables: ' + unmatchedVariables.join(', '));
        }
        if(updatedFiles.length == 0) {
            throw new Error("Failed to apply variable substitution");
        }
        for(let { file, content } of updatedFiles) {
            fs.writeFileSync(file, content);
            console.log(`Successfully updated file: ${file}`);
        }
    }

    private substituteObject(object): ValueChange[] {
        let changes: ValueChange[] = [];
        new JsonSubstitution().substituteJsonVariable(object, EnvTreeUtility.getEnvVarTree(), changes);
        return changes;
    }

    // yamlDocument.setIn() is not enough: it fails on aliases, drops the siblings of merged (<<) keys and does not find numeric keys.
    private setYamlValue(yamlDocument, yamlObject, change: ValueChange) {
        let node = yamlDocument.contents;
        for(let i = 0; i < change.path.length; i++) {
            let isLast = i == change.path.length - 1;
            let pair = yaml.isMap(node) && (node as any).items.find(item => String(item.key) === change.path[i]);
            let key = pair ? pair.key : change.path[i];
            let child = node.get(key, true);
            yamlObject = yamlObject[change.path[i]];
            if(isLast || !yaml.isCollection(child)) {
                node.set(key, isLast ? change.value : yamlDocument.createNode(yamlObject));
                return;
            }
            node = child;
        }
    }
    
    private isJson(file: string, content: string): boolean {
        try {
            let errors: jsonc.ParseError[] = [];
            let jsonObject = jsonc.parse(content, errors, { allowTrailingComma: true });
            if(errors.length > 0) {
                throw new Error(`${jsonc.printParseErrorCode(errors[0].error)} at position ${errors[0].offset}`);
            }
            if(!this.fileContentCache.has(file)) {
                this.fileContentCache.set(file, jsonObject);
            }
            return true;
        }
        catch(exception) {
            this.parseException += "JSON parse error: " + exception + "\n";
            return false;
        }
    }
    
    private isYaml(file: string, content: string) : boolean {
        try {
            // YAML accepts almost any text, so a broken JSON or XML file must not get here.
            if(['.json', '.xml', '.config'].includes(path.extname(file).toLowerCase())) {
                return false;
            }
            let yamlDocument = yaml.parseDocument(content, { merge: true });
            if(yamlDocument.errors.length > 0) {
                throw yamlDocument.errors[0];
            }
            if(!this.fileContentCache.has(file)) {
                this.fileContentCache.set(file, yamlDocument);
            }
            return true;
        }
        catch(exception) {
            this.parseException += "YAML parse error: " + exception + "\n";
            return false;
        }
    }
    
    private isXml(file: string, content: string): boolean {
        try{
            let ltxDomUtiltiyInstance = new XmlDomUtility(content);
            if(!this.fileContentCache.has(file)) {
                this.fileContentCache.set(file, ltxDomUtiltiyInstance);
            }
            return true;
        }
        catch(exception) {
            this.parseException += "XML parse error: " + exception + "\n";
            return false;
        }
    }
    
    private replaceEscapeXMLCharacters(xmlDOMNode) {
        if(!xmlDOMNode || typeof xmlDOMNode == 'string') {
            return;
        }
    
        for(var xmlAttribute in xmlDOMNode.attrs) {
            xmlDOMNode.attrs[xmlAttribute] = xmlDOMNode.attrs[xmlAttribute].replace(/'/g, "APOS_CHARACTER_TOKEN");
        }
    
        for(var xmlChild of xmlDOMNode.children) {
            this.replaceEscapeXMLCharacters(xmlChild);
        }
    }    
    
    private fileContentCache = new Map<String, any>();
    private parseException: string = "";
}

let varSub = new VariableSubstitution();
varSub.run().catch((error) => {	
    core.setFailed(error);	
});