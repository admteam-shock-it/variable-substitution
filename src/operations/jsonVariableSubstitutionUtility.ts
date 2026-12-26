import core = require("@actions/core");

import { EnvTreeUtility } from "./envVariableUtility";

export interface ValueChange {
    path: (string | number)[],
    value: any
}

export class JsonSubstitution {
    constructor() {
        this.envTreeUtil = new EnvTreeUtility();
    }

    substituteJsonVariable(jsonObject, envObject, changes: ValueChange[] = [], parentPath: (string | number)[] = []) {
        let isValueChanged: boolean = false;
        for(let jsonChild in jsonObject) {
            let jsonChildArray = jsonChild.split('.');
            let resultNode = this.envTreeUtil.checkEnvTreePath(jsonChildArray, 0, jsonChildArray.length, envObject);
            if(resultNode != undefined) {
                let path = [...parentPath, Array.isArray(jsonObject) ? Number(jsonChild) : jsonChild];
                if(resultNode.isEnd) {
                    console.log('Substituting value for key: ' + path.join('.'));
                    switch(typeof(jsonObject[jsonChild])) {
                        case 'number':
                            jsonObject[jsonChild] = resultNode.value.trim() && !isNaN(resultNode.value) ? Number(resultNode.value): resultNode.value;
                            break;
                        case 'boolean':
                            jsonObject[jsonChild] = (
                                resultNode.value == 'true' ? true : (resultNode.value == 'false' ? false : resultNode.value)
                            )
                            break;
                        case 'object':
                        case null:
                            try {
                                jsonObject[jsonChild] = JSON.parse(resultNode.value);
                            }
                            catch(exception) {
                                core.debug('unable to substitute the value. falling back to string value');
                                jsonObject[jsonChild] = resultNode.value;
                            }
                            break;
                        case 'string':
                            jsonObject[jsonChild] = resultNode.value;
                    }
                    changes.push({ path, value: jsonObject[jsonChild] });
                    isValueChanged = true;
                }
                else {
                    isValueChanged = this.substituteJsonVariable(jsonObject[jsonChild], resultNode, changes, path) || isValueChanged;
                }
            }
        }
        return isValueChanged;
    }

    private envTreeUtil: EnvTreeUtility;
}