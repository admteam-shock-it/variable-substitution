var envVarUtility = require("./envVariableUtility");
var ltx = require('ltx');

export class XmlDomUtility  {

    private xmlDomLookUpTable = {};
    private headerContent = "";
    private footerContent = "";
    private comments: string[] = [];
    private xmlDom;

    public constructor(xmlContent) {
        this.xmlDomLookUpTable = {};
        xmlContent = this.replaceComments(xmlContent);
        this.xmlDom = ltx.parse(xmlContent);
        this.readHeaderAndFooter(xmlContent);
        this.buildLookUpTable(this.xmlDom);
    }

    public getXmlDom() {
        return this.xmlDom;
    }

    /**
     * ltx drops comments, so they go through it as text tokens. CDATA is matched only to skip comments inside it.
     */
    private replaceComments(xmlContent) {
        return xmlContent.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, (match) =>
            match.startsWith("<!--") ? `XML_COMMENT_TOKEN(${this.comments.push(match) - 1})` : match
        );
    }

    private readHeaderAndFooter(xmlContent) {
        this.headerContent = xmlContent.substring(0, xmlContent.search(/<[A-Za-z_:]/));
        this.footerContent = xmlContent.substring(xmlContent.lastIndexOf(">") + 1);
    }

    public getContentWithHeader(xmlDom) {
        return xmlDom
            ? (this.headerContent + xmlDom.root().toString() + this.footerContent)
                .replace(/XML_COMMENT_TOKEN\((\d+)\)/g, (_, index) => this.comments[index])
            : "";
    }

    /**
     * Define method to create a lookup for DOM 
     */
    private buildLookUpTable(node) {
        if(node){
            let nodeName = node.name;
            if(nodeName){
                nodeName = nodeName.toLowerCase();
                let listOfNodes = this.xmlDomLookUpTable[nodeName];
                if(listOfNodes == null || !(Array.isArray(listOfNodes))) {
                    listOfNodes = [];
                    this.xmlDomLookUpTable[nodeName] = listOfNodes;
                }
                listOfNodes.push(node);
                let childNodes = node.children;
                for(let i=0 ; i < childNodes.length; i++){
                    let childNodeName = childNodes[i].name;
                    if(childNodeName) {
                        this.buildLookUpTable(childNodes[i]);
                    }
                }
            }
        }
    }

    /**
     *  Returns array of nodes which match with the tag name.
     */
    public getElementsByTagName(nodeName) {
        if(envVarUtility.isEmpty(nodeName))
            return [];
        let selectedElements = this.xmlDomLookUpTable[nodeName.toLowerCase()];
        if(!selectedElements){
            selectedElements = [];
        }
        return selectedElements;
    }

    /**
     *  Search in subtree with provided node name
     */
    public getChildElementsByTagName(node, tagName) {
        if(!envVarUtility.isObject(node) )
            return [];
        let children = node.children;
        let liveNodes = [];
        if(children){
            for( let i=0; i < children.length; i++ ){
                let childName = children[i].name;
                if( !envVarUtility.isEmpty(childName) && tagName == childName){
                    liveNodes.push(children[i]);
                }
                let liveChildNodes = this.getChildElementsByTagName(children[i], tagName);
                if(liveChildNodes && liveChildNodes.length > 0){
                    liveNodes = liveNodes.concat(liveChildNodes);
                }
            }
        }
        return liveNodes;
    }
}