import type { BrsFile, BsDiagnostic, Program } from 'brighterscript';
import { DiagnosticSeverity, ProgramBuilder, util } from 'brighterscript';
import { expect } from 'chai';
import { MaestroPlugin } from './plugin';
import { standardizePath as s } from './lib/Utils';
import * as fsExtra from 'fs-extra';
import * as path from 'path';
import undent from 'undent';
import { expectDiagnostics, expectZeroDiagnostics } from './testHelpers.spec';

let tmpPath = s`${process.cwd()}/tmp`;
let _rootDir = s`${tmpPath}/rootDir`;
let _stagingFolderPath = s`${tmpPath}/staging`;

describe('MaestroPlugin', () => {
    let program: Program;
    let builder: ProgramBuilder;
    let plugin: MaestroPlugin;
    let options;

    beforeEach(() => {
        plugin = new MaestroPlugin();
        options = {
            rootDir: _rootDir,
            stagingFolderPath: _stagingFolderPath,
            autoImportComponentScript: true
        };
        options.maestro = {
            mvvm: {},
            nodeClasses: {},
            processXMLFiles: true,
            customAnnotations: ['custom1', 'customTest2'],
            buildTimeImports: {
                'IAuthProvider': ['pkg:/source/AuthManager.bs']
            }
        };
        fsExtra.ensureDirSync(_stagingFolderPath);
        fsExtra.ensureDirSync(_rootDir);
        fsExtra.ensureDirSync(tmpPath);

        builder = new ProgramBuilder();
        builder.options = util.normalizeAndResolveConfig(options);
        builder.plugins.add(plugin);
        builder.program = builder['createProgram']();
        program = builder.program;
        program.createSourceScope(); //ensure source scope is created
        program.setFile('manifest', ``);
    });

    afterEach(() => {
        fsExtra.ensureDirSync(tmpPath);
        fsExtra.emptyDirSync(tmpPath);
        builder.dispose();
        program.dispose();
    });

    describe('binding tests', () => {
        it('reports missing VM classes on components without bindings', () => {
            plugin.afterProgramCreate(program);
            program.setFile('components/comp.xml', `
                <component name="Comp" extends="Group" vm="MissingVM">
                    <interface />
                </component>
            `);
            program.setFile('components/label.xml', `
                <component name="StaticLabel" extends="Group" vm="MissingLabelVM">
                    <children>
                        <Label text="Static text" />
                    </children>
                </component>
            `);

            program.validate();
            expectDiagnostics(program, [
                { code: 'MSTO1022', message: 'The VMClass specified "MissingLabelVM" was not found.' },
                { code: 'MSTO1022', message: 'The VMClass specified "MissingVM" was not found.' }
            ]);
        });

        it('gives error diagnostics when field bindings do not match class', async () => {
            plugin.isFrameworkAdded = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    function onChangeVisible(value)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            id='poster'
                            visible='{(onChangeVisible)}'
                            click0='{(onChangeVisible(wrong))}'
                            click1='{(onChangeVisible(wrong, signature))}'
                            click2='{(onChangeVisible(event, value, another)}'
                            click2='{(onChangeVisible(value)}'
                            click3='{(onChangeVisible())}'
                            width='1920'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.have.lengthOf(6);
            checkDiagnostic(diagnostics[0], 1010, 9);
            checkDiagnostic(diagnostics[1], 1010, 10);
            checkDiagnostic(diagnostics[2], 1010, 11);
            checkDiagnostic(diagnostics[3], 1010, 12);
            checkDiagnostic(diagnostics[4], 1026, 8);
            checkDiagnostic(diagnostics[5], 1025, 13);
        });

        it('does not give diagnostics for valid target bindings', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    public isClicked
                    function onChangeVisible(value = invalid, node = invalid)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            id='poster'
                            click0='{(onChangeVisible(node))}'
                            click1='{(onChangeVisible(value,node))}'
                            click2='{(onChangeVisible(value, node))}'
                            click3='{(onChangeVisible(value))}'
                            click4='{(onChangeVisible())}'
                            click5='{(isClicked)}'
                            width='1920'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.be.empty;
        });

        it('gives diagnostics when trying to set a function call back as a field', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    function onChangeVisible(value)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            id='poster'
                            visible='{(onChangeVisible)}'
                            click='{(onChangeVisible(value))}'
                            width='1920'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.have.lengthOf(1);
            checkDiagnostic(diagnostics[0], 1026, 8);
        });

        it('gives error diagnostics when id is not set', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    public text
                    function onChangeVisible(value)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            test='{{text}}'
                            click='{(onChangeVisible(event, value))}'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.have.lengthOf(2);
            checkDiagnostic(diagnostics[0], 1010, 7);
            checkDiagnostic(diagnostics[1], 1010, 8);
        });

        it('takes optional params into account', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    public isClicked
                    function onChangeVisible(value = invalid, node = invalid)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            id='poster'
                            click0='{(isClicked)}'
                            click1='{(onChangeVisible())}'
                            click2='{(onChangeVisible(value))}'
                            click3='{(onChangeVisible(value, node))}'
                            click3='{(onChangeVisible(node))}'
                            width='1920'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.be.empty;
        });

        it('inserts static bindings', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/vm.bs', `
                class myVM
                    public riversJson
                    public entry
                end class
            `);

            program.setFile('components/comp.bs', `
                class myVM
                    public riversJson
                    public entry
                end class
            `);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.bs" />
                    <children>
                        <Poster
                            id='poster'
                            style='{{:riversJson.styles}}'
                            entry='{{:entry}}'
                            width='1920'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.be.empty;
            expect(
                getContents('components/comp.brs')
            ).to.eql(undent`
                'import "pkg:/components/comp.bs"
                function __myVM_builder()
                    instance = {}
                    instance.new = sub()
                        m.riversJson = invalid
                        m.entry = invalid
                        m.__classname = "myVM"
                    end sub
                    return instance
                end function
                function myVM()
                    instance = __myVM_builder()
                    instance.new()
                    return instance
                end function

                function m_createNodeVars()
                    for each id in [
                        "poster"
                    ]
                        m[id] = m.top.findNode(id)
                    end for
                end function

                function init()
                    m_createNodeVars()
                end function

                function m_createVM()
                    m.vm = myVM()
                    m.vm.initialize()
                    mx_initializeBindings()
                end function

                function m_initBindings()
                    if m.vm <> invalid
                        vm = m.vm
                        if vm.onBindingsConfigured <> invalid
                            vm.onBindingsConfigured()
                        end if
                    end if
                end function

                function m_initStaticBindings()
                    if m.vm <> invalid
                        vm = m.vm
                        m.poster.style = mc_getPath(vm,"riversJson.styles")
                        m.poster.entry = vm.entry
                    end if
                end function
            `);
        });

        it('warns when field bindings are not public', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class myVM
                    private width
                    private function onChangeVisible(value)
                    end function
                end class
            `);
            program.setFile('components/comp.brs', ``);

            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <children>
                        <Poster
                            visible='{(onChangeVisible(value))}'
                            id='topBanner'
                            width='{{width}}'
                            height='174'
                            uri=''
                            translation='[0,0]' />
                    </children>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.not.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.not.be.empty;
        });

        it('does not manipulate non binding xml files', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.be.empty;

            expect(
                getContents('components/comp.xml')
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                </component>
            `);
        });

        it('removes the vm attribute from a valid component without bindings', async () => {
            plugin.afterProgramCreate(program);
            plugin.bindingProcessor.config.mvvm.createCodeBehindFilesWhenNeeded = false;
            program.setFile('source/myVM.bs', `
                class myVM
                end class
            `);
            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.be.empty;

            expect(
                getContents('components/comp.xml')
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                </component>
            `);
        });
    });

    describe('general tests', () => {

        it('does not manipulate xml files that are in default ignored folders (roku_modules)', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('components/roku_modules/mv/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="Myclass">
                    <interface>
                    </interface>
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
            program.validate();
            expectZeroDiagnostics(program);
            await builder.transpile();
            expectZeroDiagnostics(program);

            expect(
                getContents('components/roku_modules/mv/comp.xml')
                //note - we still remove illegal vm attribute
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
        });

        it('does not manipulate xml files when xml processing is disabled', async () => {
            plugin.maestroConfig.processXMLFiles = false;
            plugin.afterProgramCreate(program);
            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="Myclass">
                    <interface>
                    </interface>
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.be.empty;

            expect(
                getContents('components/comp.xml')
                //note - we still remove illegal vm attribute
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
        });

        it('can turnoff default default ignored folders ', async () => {
            plugin.maestroConfig = {
                extraValidation: {},
                addFrameworkFiles: false,
                excludeFilters: [],
                mvvm: {},
                nodeClasses: {},
                processXMLFiles: true
            };
            plugin.importProcessor.config = plugin.maestroConfig;

            plugin.afterProgramCreate(program);
            program.setFile('components/roku_modules/mv/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="Myclass">
                    <interface>
                    </interface>
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.not.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.not.be.empty;

            expect(
                getContents('components/roku_modules/mv/comp.xml')
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children>
                        <Label id="test" />
                    </children>
                </component>
            `);
        });

        it('does not manipulate files in specified folders ', async () => {
            plugin.maestroConfig = {
                extraValidation: {},
                addFrameworkFiles: false,
                excludeFilters: ['**/ignored/**/*.*'],
                mvvm: {},
                nodeClasses: {}
            };
            plugin.importProcessor.config = plugin.maestroConfig;

            plugin.afterProgramCreate(program);
            program.setFile('components/ignored/mv/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="Myclass">
                    <interface>
                    </interface>
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
            program.validate();
            expect(program.getDiagnostics()).to.be.empty;
            await builder.transpile();
            console.log(builder.getDiagnostics());
            expect(builder.getDiagnostics()).to.be.empty;

            expect(
                getContents('components/ignored/mv/comp.xml')
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children>
                        <Label id="test" text="{{field}}" />
                    </children>
                </component>
            `);
        });
    });

    describe('node class tests', () => {

        it('gives diagnostics for generated nodeclass components', () => {
            plugin.afterProgramCreate(program);

            program.setFile('source/VM.bs', `
                @node("MyNodeClass", "Group")
                class VM
                    function new()
                    end function
                end class
            `);
            program.validate();
            //the srcPath for this file should be relative to rootDir, not cwd
            expect(
                program.getFile('components/maestro/generated/MyNodeClass.xml').srcPath
            ).to.eql(
                s`${_rootDir}/components/maestro/generated/MyNodeClass.xml`
            );
        });

        it('parses a node class with no errors', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.equal(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.title = ""
                    m.top.content = ""
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function
            `);
        });

        it('parses tunnels public functions', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function

                    public function someFunction()
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                        <function name="someFunction" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.title = ""
                    m.top.content = ""
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function

                function someFunction(dummy = invalid)
                    return m.someFunction()
                end function
            `);
        });

        it('ternary works with m.top substitution', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public validText = ""
                    public invalidText = ""
                    public text = ""
                    public isValid = false

                    function new()
                    end function

                    public function someFunction()
                        m.text = m.isValid ? m.validText : m.invalidText
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="validText" type="string" />
                        <field id="invalidText" type="string" />
                        <field id="text" type="string" />
                        <field id="isValid" type="boolean" />
                        <function name="someFunction" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.validText = ""
                    m.top.invalidText = ""
                    m.top.text = ""
                    m.top.isValid = false
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function

                function someFunction(dummy = invalid)
                    return m.someFunction()
                end function
            `);
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
            function __Comp_builder()
                instance = {}
                instance.new = function()
                    m.validText = ""
                    m.invalidText = ""
                    m.text = ""
                    m.isValid = false
                    m.__classname = "Comp"
                end function
                instance.someFunction = function()
                    m.top.text = (function(__bsCondition, )
                            if __bsCondition then
                                return m.top.validText
                            else
                                return m.top.invalidText
                            end if
                        end function)(m.top.isValid, )
                end function
                return instance
            end function
            function Comp()
                instance = __Comp_builder()
                instance.new()
                return instance
            end function

            `);
        });

        it('does not generate code behind if nocode annotation is present', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @nocode
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function

                    public function someFunction()
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                        <function name="someFunction" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(fsExtra.pathExistsSync(path.join(_stagingFolderPath, 'components/maestro/generated/Comp.brs'))).to.be.false;
        });

        it('parses tunnels public functions with parameter', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function

                    public function defaultAndType(x = 5 as integer, y = 10 as integer)
                    end function

                    public function defaultOnly(x = 5, y = 10)
                    end function

                    public function typeOnly(x as integer, y as integer)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                        <function name="defaultAndType" />
                        <function name="defaultOnly" />
                        <function name="typeOnly" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);
            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.title = ""
                m.top.content = ""
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function

            function defaultAndType(x = 5, y = 10)
                return m.defaultAndType(x, y)
            end function

            function defaultOnly(x = 5, y = 10)
                return m.defaultOnly(x, y)
            end function

            function typeOnly(x = invalid, y = invalid)
                return m.typeOnly(x, y)
            end function`);
        });

        it('parses tunnels public functions with parameter, when enum or interface', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function

                    public function both(color = test.Color.red as test.Color, color2 = test.Color.green as test.Color)
                    end function

                    public function defaultOnly(color = test.Color.red, color2 = test.Color.green)
                    end function

                    public function typeOnly(color as test.Color, color2 as test.Color)
                    end function

                end class

                namespace test
                    enum Color
                        red = 1
                        green = 2
                    end enum
                end namespace
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                        <function name="both" />
                        <function name="defaultOnly" />
                        <function name="typeOnly" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);
            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.title = ""
                m.top.content = ""
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function

            function both(color = 1, color2 = 2)
                return m.both(color, color2)
            end function

            function defaultOnly(color = 1, color2 = 2)
                return m.defaultOnly(color, color2)
            end function

            function typeOnly(color = invalid, color2 = invalid)
                return m.typeOnly(color, color2)
            end function`);
        });

        it('hooks up public fields with observers', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function

                    private function onTitleChange(value)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);
            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.title = ""
                    m.top.content = ""
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function on_title(event)
                    m.onTitleChange(event.getData())
                end function

                function m_wireUpObservers()
                    m.top.observeField("title", "on_title")
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function
            `);
        });

        it('hooks up public fields with observers - allows @rootOnly observer', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @rootOnly
                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function

                    private function onTitleChange(value)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="title" type="string" />
                        <field id="content" type="string" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.title = ""
                    m._p_title = invalid
                    m.top.content = ""
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function on_title(event)
                    v = event.getData()
                    if type(v) <> "roSGNode" or not v.isSameNode(m._p_title)
                        m._p_title = v
                        m.onTitleChange(event.getData())
                    end if
                end function

                function m_wireUpObservers()
                    m.top.observeField("title", "on_title")
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function
            `);
        });

        it('manages inferred and specific field types', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class TestClass
                end class
                @node("Comp", "Group")
                class Comp

                public clazzTyped as TestClass
                    public s = "string"
                    public num = 2
                    public numFloat = 2.5
                    public arr = [1,2,3]
                    public aa = {id:"1"}
                    public clazz = new TestClass()
                    public sTyped as string
                    public numTyped as integer
                    public numFloatTyped as float
                    public arrTyped as mc.types.array
                    public aaTyped as mc.types.assocarray

                    function new()
                    end function

                    private function onTitleChange(value)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && !d.message.includes('mc.types.'))).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="clazzTyped" type="assocarray" />
                        <field id="s" type="string" />
                        <field id="num" type="integer" />
                        <field id="numFloat" type="float" />
                        <field id="arr" type="array" />
                        <field id="aa" type="assocarray" />
                        <field id="clazz" type="assocarray" />
                        <field id="sTyped" type="string" />
                        <field id="numTyped" type="integer" />
                        <field id="numFloatTyped" type="float" />
                        <field id="arrTyped" type="array" />
                        <field id="aaTyped" type="assocarray" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    m.top.clazzTyped = invalid
                    m.top.s = "string"
                    m.top.num = 2
                    m.top.numFloat = 2.5
                    m.top.arr = [
                        1
                        2
                        3
                    ]
                    m.top.aa = {
                        id: "1"
                    }
                    m.top.clazz = invalid
                    m.top.sTyped = invalid
                    m.top.numTyped = invalid
                    m.top.numFloatTyped = invalid
                    m.top.arrTyped = invalid
                    m.top.aaTyped = invalid
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function
            `);
        });

        it('supports enum type in public fields', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                enum myEnum
                    text = "v"
                end enum
                namespace myNamespace
                    enum nsEnum1
                        value1 = 1.0
                        floatValue = 2.0
                    end enum
                end namespace
                class TestClass
                end class
                @node("Comp", "Group")
                class Comp

                    public e1 = myEnum.text
                    public e2 = myNamespace.nsEnum1.value1
                    public e3 = myNamespace.nsEnum1.floatValue

                    function new()
                    end function

                    private function onTitleChange(value)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expectZeroDiagnostics(builder);

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="e1" type="string" />
                        <field id="e2" type="float" />
                        <field id="e3" type="float" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.e1 = "v"
                m.top.e2 = 1
                m.top.e3 = 2
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function`);
        });
        it('supports negative integers and floats in public fields', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public e1 = -1
                    public e2 = -100.0

                    function new()
                    end function

                    private function onTitleChange(value)
                    end function

                end class
            `);
            program.validate();
            await builder.transpile();
            expectZeroDiagnostics(builder);

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="e1" type="integer" />
                        <field id="e2" type="float" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.e1 = - 1
                m.top.e2 = - 100
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function`);
        });
        it('supports interface type in public fields', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                interface myInterface
                    text as string
                end interface
                namespace myNamespace
                    interface myInterface
                        text as string
                    end interface
                end namespace
                @node("Comp", "Group")
                class Comp

                    public e1 as myInterface
                    public e2 as myNamespace.myInterface

                    function new()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && !d.message.includes('mc.types.'))).to.be.empty;

            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <field id="e1" type="assocarray" />
                        <field id="e2" type="assocarray" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.e1 = invalid
                m.top.e2 = invalid
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function`);
        });

        it('gives diagnostics for missing observer function params', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;

        });

        it('does not give diagnostics for missing new function', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    public content = ""
                end class
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
            'import "pkg:/source/comp.bs"

            function init()
                m.top.content = ""
                instance = __Comp_builder()
                instance.delete("top")
                instance.delete("global")
                top = m.top
                m.append(instance)
                m.__isVMCreated = true
                m.new()
                m.top = top
                m_wireUpObservers()
            end function

            function m_wireUpObservers()
            end function

            function __m_setTopField(field, value)
                if m.top.doesExist(field)
                    m.top[field] = value
                end if
                return value
            end function
            `);
        });

    });

    it('gives diagnostics when a task does not extend task', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @task("TaskTest", "Group")
                class Comp
                    function execute(args)
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.have.lengthOf(1);
    });

    it('gives diagnostics when a task nor parent extending component does not extend task', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @node("ParentTask", "Group")
                class Extended
                end class

                @task("TaskTest", "ParentTask")
                class Comp
                    function execute(args)
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;
    });
    it('does not give diagnostics when parent extends Task', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @task("ParentTask", "Task")
                class Extended
                    function execute(args)
                    end function
                end class

                @task("TaskTest", "ParentTask")
                class Comp
                    function execute(args)
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
        expect(
            getContents('components/maestro/generated/TaskTest.brs')
        ).to.eql(undent`
        'import "pkg:/source/comp.bs"

        function __m_setTopField(field, value)
            if m.top.doesExist(field)
                m.top[field] = value
            end if
            return value
        end function

        function init()
            m.top.functionName = "exec"
        end function

        function exec()
            instance = __Comp_builder()
            m.top.output = mc_private_taskExec(instance)
        end function`);
        expect(
            getContents('components/maestro/generated/TaskTest.xml')
        ).to.eql(undent`
        <?xml version="1.0" encoding="UTF-8" ?>
        <component name="TaskTest" extends="ParentTask">
            <interface>
                <field id="args" type="assocarray" />
                <field id="output" type="assocarray" />
                <function name="exec" />
            </interface>
            <script type="text/brightscript" uri="pkg:/source/roku_modules/maestro/private/MaestroPluginUtils.brs" />
            <script type="text/brightscript" uri="pkg:/components/maestro/generated/TaskTest.brs" />
            <children />
        </component>`);
    });

    it('does not give diagnostics when regular component extends Task', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @task("TaskTest", "Task")
                class Comp
                    function execute(args)
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
        expect(
            getContents('components/maestro/generated/TaskTest.brs')
        ).to.eql(undent(`
        'import "pkg:/source/comp.bs"

        function __m_setTopField(field, value)
            if m.top.doesExist(field)
                m.top[field] = value
            end if
            return value
        end function

        function init()
            m.top.functionName = "exec"
        end function

        function exec()
            instance = __Comp_builder()
            m.top.output = mc_private_taskExec(instance)
        end function`));
        expect(
            getContents('components/maestro/generated/TaskTest.xml')
        ).to.eql(undent(`
        <?xml version="1.0" encoding="UTF-8" ?>
        <component name="TaskTest" extends="Task">
            <interface>
                <field id="args" type="assocarray" />
                <field id="output" type="assocarray" />
                <function name="exec" />
            </interface>
            <script type="text/brightscript" uri="pkg:/source/roku_modules/maestro/private/MaestroPluginUtils.brs" />
            <script type="text/brightscript" uri="pkg:/components/maestro/generated/TaskTest.brs" />
            <script type="text/brightscript" uri="pkg:/source/comp.brs" />
            <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
            <children />
        </component>
        `));

    });
    it('does not produce diagnostics for missing observer function when extra validation is enabled', async () => {
        plugin.maestroConfig.extraValidation.doExtraValidation = false;
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
        expect(
            getContents('components/maestro/generated/Comp.brs')
        ).to.eql(undent`
        'import "pkg:/source/comp.bs"

        function init()
            m.top.title = ""
            m.top.content = ""
            instance = __Comp_builder()
            instance.delete("top")
            instance.delete("global")
            top = m.top
            m.append(instance)
            m.__isVMCreated = true
            m.new()
            m.top = top
            m_wireUpObservers()
        end function

        function on_title(event)
            m.onTitleChange()
        end function

        function m_wireUpObservers()
            m.top.observeField("title", "on_title")
        end function

        function __m_setTopField(field, value)
            if m.top.doesExist(field)
                m.top[field] = value
            end if
            return value
        end function`);
    });

    it('gives diagnostics for wrong observer function params', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function

                    private function onTitleChange(too, manyParams)
                    end function

                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;

    });
    it('gives diagnostics for wrong constructor function params', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                    function new()
                    end function
                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;

    });
    it('gives diagnostics for no constructor', async () => {
        plugin.afterProgramCreate(program);
        program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    @observer("onTitleChange")
                    public title = ""
                    public content = ""

                end class
            `);
        program.validate();
        await builder.transpile();
        expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;

    });
    describe('reflection', () => {

        it('adds __classname to all classes in a project', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function
               end class
            `);
            program.setFile('source/myClass.bs', `
                class myClass
                    public title
                end class
                namespace myNamespace
                        class myNamespacedClass
                            public title
                        end class
                end namespace
            `);
            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            let classFile = program.getFile<BrsFile>('source/myClass.bs');
            let cs = classFile.parser.references.classStatements[0];
            expect(cs.body.length === 3);
            expect(cs.fields.length === 2);
            expect(cs.memberMap['__className'].name.text === '__className');
            expect(
                getContents('source/myClass.brs')
            ).to.eql(undent`
                function __myClass_builder()
                    instance = {}
                    instance.new = sub()
                        m.title = invalid
                        m.__classname = "myClass"
                    end sub
                    return instance
                end function
                function myClass()
                    instance = __myClass_builder()
                    instance.new()
                    return instance
                end function
                function __myNamespace_myNamespacedClass_builder()
                    instance = {}
                    instance.new = sub()
                        m.title = invalid
                        m.__classname = "myNamespace.myNamespacedClass"
                    end sub
                    return instance
                end function
                function myNamespace_myNamespacedClass()
                    instance = __myNamespace_myNamespacedClass_builder()
                    instance.new()
                    return instance
                end function
            `);
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = function()
                        m.title = ""
                        m.content = ""
                        m.__classname = "Comp"
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('adds __classname, in subclasses', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/myClass.bs', `
                class ClassA
                    public title
                end class
                class ClassB extends ClassA
                    public title2
                end class
            `);
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            let classFile = program.getFile<BrsFile>('source/myClass.bs');
            let cs = classFile.parser.references.classStatements[0];
            expect(cs.body.length === 3);
            expect(cs.fields.length === 2);
            expect(cs.memberMap['__className'].name.text === '__className');
            expect(
                getContents('source/myClass.brs')
            ).to.eql(undent`
                function __ClassA_builder()
                    instance = {}
                    instance.new = sub()
                        m.title = invalid
                        m.__classname = "ClassA"
                    end sub
                    return instance
                end function
                function ClassA()
                    instance = __ClassA_builder()
                    instance.new()
                    return instance
                end function
                function __ClassB_builder()
                    instance = __ClassA_builder()
                    instance.super0_new = instance.new
                    instance.new = sub()
                        m.super0_new()
                        m.title2 = invalid
                        m.__classname = "ClassB"
                    end sub
                    return instance
                end function
                function ClassB()
                    instance = __ClassB_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        describe('extra validation', () => {

            it('gives diagnostic for unknown field', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @strict
                    class VM
                        public fieldA
                        function doStuff()
                        m.fieldA = "ok"
                        m.fieldB = "notOk"
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.not.be.empty;
            });

            it('gives diagnostic for unknown field; but skips valid skips', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @strict
                    class VM
                        public fieldA
                        function doStuff()
                        ? m.__className
                        m.__className = "foo"
                        ? m.doesExist("foo")
                        ? m.lookup("foo")
                        ? m.keys("foo")
                        ? m.count("foo")
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            });

            it('gives diagnostic for  unknown function', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @strict
                    class VM
                        function doStuff()
                        m.notThere()
                        end function

                        function other()
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.not.be.empty;
            });
            it('does not give diagnostic for field in superclass', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        public isThere
                        protected isThereToo
                    end class
                `);

                program.setFile('source/SubVM.bs', `
                    class SubVM extends VM
                        function doStuff2()
                        m.isthere = true
                        m.isthereToo = true
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            });
            it('takes into account d files from roku modules', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        public isThere
                    end class
                `);

                program.setFile('source/SubVM.bs', `
                    class SubVM extends VM
                        function doStuff2()
                        m.isthere = true
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            });

            it('does not give diagnostic for function in superclass', () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        function there()
                        end function
                    end class
                `);

                program.setFile('source/SubVM.bs', `
                    class SubVM extends VM
                        function doStuff2()
                        m.there()
                        end function
                    end class
                `);
                program.validate();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            });
            it('gives diagnostics for function that is not in scope', async () => {
                plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
                plugin.afterProgramCreate(program);
                program.setFile('source/superComp.bs', `
                namespace stuff
                    class Comp

                    public title = ""
                    public content = ""

                    function new()
                    end function

                    private function getTheTitle(title)
                    end function
                    end class
                    function notImported()
                    end function
                end namespace
                `);
                program.setFile('source/comp.bs', `
                'import "pkg:/source/superComp.bs"
                `);
                program.setFile('source/comp2.bs', `
                    import "pkg:/source/comp.bs"
                    class Comp2

                        function new(thing)
                            thing = new stuff.Comp()
                            stuff.notImported()
                            ? thing.title
                            ? thing.content
                            ? thing.getTheTitle("hello")
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.not.empty;

            });

            it('does not give extra validation error when disabled', async () => {
                plugin.maestroConfig.extraValidation.doExtraImportValidation = false;
                plugin.afterProgramCreate(program);
                program.setFile('source/superComp.bs', `
                    namespace stuff
                        class Comp

                        public title = ""
                        public content = ""

                        function new()
                        end function

                        private function getTheTitle(title)
                        end function
                        end class
                        function notImported()
                        end function
                    end namespace
                `);
                program.setFile('source/comp.bs', `
                    'import "pkg:/source/superComp.bs"
                `);
                program.setFile('source/comp2.bs', `
                    import "pkg:/source/comp.bs"
                    class Comp2

                        function new(thing)
                            thing = new stuff.Comp()
                            stuff.notImported()
                            ? thing.title
                            ? thing.content
                            ? thing.getTheTitle("hello")
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            });
        });

        describe('vms', () => {
            it('replaces m.value = with m.setField', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @useSetField
                    class VM

                        public fieldA
                        public fieldB
                        private fieldC
                        function doStuff()
                            m.setField("fieldA", "val1")
                            m.fieldA = "val1"
                            m.fieldB = {this:"val2"}
                            m.fieldC = {this:"val1"}
                            m.notKnown = true
                            m.fieldA = something.getVAlues({this:"val1"}, "sdfd")
                        end function
                   end class
                `);
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
                    function __VM_builder()
                        instance = {}
                        instance.new = sub()
                            m.fieldA = invalid
                            m.fieldB = invalid
                            m.fieldC = invalid
                            m.__classname = "VM"
                        end sub
                        instance.doStuff = function()
                            m.setField("fieldA", "val1")
                            m.setField("fieldA", "val1")
                            m.setField("fieldB", {
                                this: "val2"
                            })
                            m.fieldC = {
                                this: "val1"
                            }
                            m.notKnown = true
                            m.setField("fieldA", something.getVAlues({
                                this: "val1"
                            }, "sdfd"))
                        end function
                        return instance
                    end function
                    function VM()
                        instance = __VM_builder()
                        instance.new()
                        return instance
                    end function
                `);
            });

            it('replaces m.value = with m.setField, when field is defined in super class', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @useSetField
                    class VM

                        public fieldA
                        public fieldB
                        private fieldC
                        function doStuff()
                        end function
                   end class
                    class ChildVM extends VM
                        override function doStuff()
                            m.setField("fieldA", "val1")
                            m.fieldA = "val1"
                            m.fieldB = {this:"val2"}
                            m.fieldC = {this:"val1"}
                            m.notKnown = true
                            something = {}
                            m.fieldA = something.getValues({this:"val1"}, "key")
                        end function
                   end class
                `);
                program.validate();
                await builder.transpile();

                // expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
            function __VM_builder()
                instance = {}
                instance.new = sub()
                    m.fieldA = invalid
                    m.fieldB = invalid
                    m.fieldC = invalid
                    m.__classname = "VM"
                end sub
                instance.doStuff = function()
                end function
                return instance
            end function
            function VM()
                instance = __VM_builder()
                instance.new()
                return instance
            end function
            function __ChildVM_builder()
                instance = __VM_builder()
                instance.super0_new = instance.new
                instance.new = sub()
                    m.super0_new()
                end sub
                instance.super0_doStuff = instance.doStuff
                instance.doStuff = function()
                    m.setField("fieldA", "val1")
                    m.setField("fieldA", "val1")
                    m.setField("fieldB", {
                        this: "val2"
                    })
                    m.fieldC = {
                        this: "val1"
                    }
                    m.notKnown = true
                    something = {}
                    m.setField("fieldA", something.getValues({
                        this: "val1"
                    }, "key"))
                end function
                return instance
            end function
            function ChildVM()
                instance = __ChildVM_builder()
                instance.new()
                return instance
            end function
                `);
            });
        });

        describe('ioc', () => {
            it('wires up fields with inject annotations', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        @inject("Entitlements")
                        public fieldA
                        @injectClass("mc.collections.FieldMapper")
                        public fieldB
                   end class
                   namespace mc.collections
                    class FieldMapper
                    end class
                   end namespace
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
                    function __VM_builder()
                        instance = {}
                        instance.new = sub()
                            m.fieldA = mioc_getInstance("Entitlements", invalid, invalid)
                            m.fieldB = mioc_getClassInstance("mc.collections.FieldMapper")
                            m.__classname = "VM"
                        end sub
                        return instance
                    end function
                    function VM()
                        instance = __VM_builder()
                        instance.new()
                        return instance
                    end function
                    function __mc_collections_FieldMapper_builder()
                        instance = {}
                        instance.new = sub()
                            m.__classname = "mc.collections.FieldMapper"
                        end sub
                        return instance
                    end function
                    function mc_collections_FieldMapper()
                        instance = __mc_collections_FieldMapper_builder()
                        instance.new()
                        return instance
                    end function
                `);
            });
            it('wires up fields with inject annotations and uses default values', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        @inject("myString")
                        public fieldA = "defaultKey"
                        @inject("myBool")
                        public fieldB = true
                        @inject("myKey", "fromHere")
                        public fieldC = 23
                        @inject("myKey")
                        public fieldD as string
                        @inject("myKey")
                        public fieldE as boolean
                        @inject("myKey")
                        public fieldF as integer
                        @inject("myKey", "fromHere")
                        public fieldG as string
                        @inject("myKey", "fromHere")
                        public fieldH as boolean
                        @inject("myKey", "fromHere")
                        public fieldI as integer
                        @inject("myKey")
                        public fieldJ as mc.types.assocarray
                        @inject("myKey")
                        public fieldK as mc.types.array
                        @inject("myKey")
                        public fieldL = []
                        @inject("myKey")
                        public fieldM = ["one", "two"]
                        @inject("myKey")
                        public fieldN = {}
                        @inject("myKey")
                        public fieldO = {"one": "two"}
                   end class
                   namespace mc.types
                        class Node
                            sub new()
                            end sub
                            public __classname as string
                        end class
                        class Array
                            sub new()
                            end sub
                            public __classname as string
                        end class
                        class AssocArray
                            sub new()
                            end sub
                            public __classname as string
                        end class
                    end namespace
                   namespace mc.collections
                    class FieldMapper
                    end class
                   end namespace
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
            function __VM_builder()
                instance = {}
                instance.new = sub()
                    m.fieldA = mioc_getInstance("myString", invalid, "defaultKey")
                    m.fieldB = mioc_getInstance("myBool", invalid, true)
                    m.fieldC = mioc_getInstance("myKey", "fromHere", 23)
                    m.fieldD = mioc_getInstance("myKey", invalid, "")
                    m.fieldE = mioc_getInstance("myKey", invalid, false)
                    m.fieldF = mioc_getInstance("myKey", invalid, 0)
                    m.fieldG = mioc_getInstance("myKey", "fromHere", "")
                    m.fieldH = mioc_getInstance("myKey", "fromHere", false)
                    m.fieldI = mioc_getInstance("myKey", "fromHere", 0)
                    m.fieldJ = mioc_getInstance("myKey", invalid, {})
                    m.fieldK = mioc_getInstance("myKey", invalid, [])
                    m.fieldL = mioc_getInstance("myKey", invalid, [])
                    m.fieldM = mioc_getInstance("myKey", invalid, [
                        "one"
                        "two"
                    ])
                    m.fieldN = mioc_getInstance("myKey", invalid, {})
                    m.fieldO = mioc_getInstance("myKey", invalid, {
                        "one": "two"
                    })
                    m.__classname = "VM"
                end sub
                return instance
            end function
            function VM()
                instance = __VM_builder()
                instance.new()
                return instance
            end function
            function __mc_types_Node_builder()
                instance = {}
                instance.new = sub()
                    m.__classname = invalid
                    m.__className = "mc.types.Node"
                end sub
                return instance
            end function
            function mc_types_Node()
                instance = __mc_types_Node_builder()
                instance.new()
                return instance
            end function
            function __mc_types_Array_builder()
                instance = {}
                instance.new = sub()
                    m.__classname = invalid
                    m.__className = "mc.types.Array"
                end sub
                return instance
            end function
            function mc_types_Array()
                instance = __mc_types_Array_builder()
                instance.new()
                return instance
            end function
            function __mc_types_AssocArray_builder()
                instance = {}
                instance.new = sub()
                    m.__classname = invalid
                    m.__className = "mc.types.AssocArray"
                end sub
                return instance
            end function
            function mc_types_AssocArray()
                instance = __mc_types_AssocArray_builder()
                instance.new()
                return instance
            end function
            function __mc_collections_FieldMapper_builder()
                instance = {}
                instance.new = sub()
                    m.__classname = "mc.collections.FieldMapper"
                end sub
                return instance
            end function
            function mc_collections_FieldMapper()
                instance = __mc_collections_FieldMapper_builder()
                instance.new()
                return instance
            end function`);
            });

            it('honors enums as default values', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        @inject("myEnum")
                        public fieldA = mc.enumValue.first
                        @inject("myEnum")
                        public fieldB = mc.enumValue.second
                        @inject("myEnum")
                        public fieldC = mc.enumIntValue.first
                        @inject("myEnum")
                        public fieldD = mc.enumIntValue.second
                   end class
                   namespace mc
                        enum enumValue
                            first = "firstValue"
                            second = "secondValue"
                        end enum
                        enum enumIntValue
                            first = 1
                            second = 2
                        end enum
                   end namespace
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs').trim()
                ).to.eql(undent`
                    function __VM_builder()
                        instance = {}
                        instance.new = sub()
                            m.fieldA = mioc_getInstance("myEnum", invalid, "firstValue")
                            m.fieldB = mioc_getInstance("myEnum", invalid, "secondValue")
                            m.fieldC = mioc_getInstance("myEnum", invalid, 1)
                            m.fieldD = mioc_getInstance("myEnum", invalid, 2)
                            m.__classname = "VM"
                        end sub
                        return instance
                    end function
                    function VM()
                        instance = __VM_builder()
                        instance.new()
                        return instance
                    end function`.trim());
            });

            it('allows instantiation of class objects from annotation', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        @inject("Entitlements")
                        public fieldA
                        @createClass("ChildVM")
                        public fieldB
                        @createClass("ChildVM", "arg1", "arg2")
                        public fieldC
                    end class
                    class ChildVM extends VM
                    end class
                `);
                program.validate();
                await builder.transpile();
                expectZeroDiagnostics(builder);
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
                    function __VM_builder()
                        instance = {}
                        instance.new = sub()
                            m.fieldA = mioc_getInstance("Entitlements", invalid, invalid)
                            m.fieldB = mioc_createClassInstance("ChildVM")
                            m.fieldC = mioc_createClassInstance("ChildVM", ["arg1","arg2"])
                            m.__classname = "VM"
                        end sub
                        return instance
                    end function
                    function VM()
                        instance = __VM_builder()
                        instance.new()
                        return instance
                    end function
                    function __ChildVM_builder()
                        instance = __VM_builder()
                        instance.super0_new = instance.new
                        instance.new = sub()
                            m.super0_new()
                        end sub
                        return instance
                    end function
                    function ChildVM()
                        instance = __ChildVM_builder()
                        instance.new()
                        return instance
                    end function
                `);
            });

            it('gives diagnostics when the injection annotations are malformed', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class VM
                        @inject()
                        public fieldA
                        @inject("")
                        public fieldB
                        @createClass("")
                        public fieldC
                        @createClass("notInScope")
                        public fieldD
                        @createClass("ChildVM", bad, values) 'bs:disable-line 1001
                        public fieldE
                        @sync
                        @inject("noPathPublic")
                        public fieldF
                        @sync
                        @inject("noPath")
                        private fieldG
                        @sync
                        @inject("notPrivate", "name")
                        public fieldH
                    end class
                `);
                program.validate();
                await builder.transpile();
                expectDiagnostics(program, [
                    { code: 'MSTO1042', message: 'Inject annotation on VM.fieldA must supply one argument' },
                    { code: 'MSTO1042', message: 'Inject annotation on VM.fieldB must supply one argument' },
                    { code: 'MSTO1042', message: 'Inject annotation on VM.fieldC must supply one argument' },
                    //TODO why is this diagnostic missing?
                    // { code: 'MSTO1043', message: 'cannot inject ChildVM into field VM.fieldE. It is not in scope' },
                    { code: 'MSTO1043', message: 'cannot inject notInScope into field VM.fieldD. It is not in scope' },
                    { code: 'MSTO1056' },
                    { code: 'MSTO1056' },
                    { code: 'MSTO1057' }
                ]);
            });

            it('gives diagnostics when the injection public field with sync @nodeclass', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @node("test", "Group")
                    class VM
                        @sync
                        @inject("user","publicInvalid")
                        public fieldA as string
                        @sync
                        @inject("user", "valid")
                        private fieldB as string

                        function new()
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
                expect(d).to.have.lengthOf(1);
                expect(d[0].code).to.equal('MSTO1056');
            });

            it('gives diagnostic when a public nodeclass function has too many params', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    @node("test", "Group")
                    class VM
                        function okay1(a1 as string)
                        end function
                        function okay2(a1 as string, a2 as string)
                        end function
                        function okay3(a1 as string, a2 as string, a3 as string)
                        end function
                        function okay4(a1 as string, a2 as string, a3 as string, a4 as string)
                        end function
                        function okay5(a1 as string, a2 as string, a3 as string, a4 as string, a5 as string)
                        end function
                        function tooManyArgs(a1 as string, a2 as string, a3 as string, a4 as string, a5 as string, a6 as string)
                        end function

                        function new()
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
                expect(d).to.have.lengthOf(1);
                expect(d[0].code).to.equal('MSTO1060');
            });

            it('allows observing of an injected field', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class MyView
                        @sync
                        @inject("Entitlements", "isLoggedIn")
                        private fieldA
                        @sync
                        @inject("user", "Entitlements.isLoggedIn")
                        private fieldB
                        @sync
                        @inject("user", "Entitlements.valid.isLoggedIn")
                        private fieldC
                        @sync
                        @observer("onFieldChange")
                        @inject("Entitlements", "isLoggedIn")
                        private fieldD
                        @sync
                        @observer("onFieldChange")
                        @inject("user", "Entitlements.isLoggedIn")
                        private fieldE
                        @sync
                        @observer("onFieldChange")
                        @inject("user", "Entitlements.valid.isLoggedIn")
                        private fieldF

                        function onFieldChange(value)
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
                    function __MyView_builder()
                        instance = {}
                        instance.new = sub()
                            m.fieldA = m._addIOCObserver("fieldA", "Entitlements", "isLoggedIn", "", "isLoggedIn", invalid)
                            m.fieldB = m._addIOCObserver("fieldB", "user", "Entitlements.isLoggedIn", "Entitlements", "isLoggedIn", invalid)
                            m.fieldC = m._addIOCObserver("fieldC", "user", "Entitlements.valid.isLoggedIn", "Entitlements.valid", "isLoggedIn", invalid)
                            m.fieldD = m._addIOCObserver("fieldD", "Entitlements", "isLoggedIn", "", "isLoggedIn", m.onfieldchange )
                            m.fieldE = m._addIOCObserver("fieldE", "user", "Entitlements.isLoggedIn", "Entitlements", "isLoggedIn", m.onfieldchange )
                            m.fieldF = m._addIOCObserver("fieldF", "user", "Entitlements.valid.isLoggedIn", "Entitlements.valid", "isLoggedIn", m.onfieldchange )
                            m.__classname = "MyView"
                        end sub
                        instance.onFieldChange = function(value)
                        end function
                        return instance
                    end function
                    function MyView()
                        instance = __MyView_builder()
                        instance.new()
                        return instance
                    end function
                `);
            });

            it('allows injecting with a dot value', async () => {
                plugin.afterProgramCreate(program);

                program.setFile('source/VM.bs', `
                    class MyView
                        @inject("Entitlements.isLoggedIn")
                        private fieldA
                        @inject("user.Entitlements.isLoggedIn")
                        private fieldB

                        @sync
                        @inject("Entitlements.isLoggedIn")
                        private fieldC

                        @sync
                        @inject("user.Entitlements.isLoggedIn")
                        private fieldD

                        function onFieldChange(value)
                        end function
                    end class
                `);
                program.validate();
                await builder.transpile();
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    getContents('source/VM.brs')
                ).to.eql(undent`
                function __MyView_builder()
                    instance = {}
                    instance.new = sub()
                        m.fieldA = mioc_getInstance("Entitlements", "isLoggedIn", invalid)
                        m.fieldB = mioc_getInstance("user", "Entitlements.isLoggedIn", invalid)
                        m.fieldC = m._addIOCObserver("fieldC", "Entitlements", "isLoggedIn", "", "isLoggedIn", invalid)
                        m.fieldD = m._addIOCObserver("fieldD", "user", "Entitlements.isLoggedIn", "Entitlements", "isLoggedIn", invalid)
                        m.__classname = "MyView"
                    end sub
                    instance.onFieldChange = function(value)
                    end function
                    return instance
                end function
                function MyView()
                    instance = __MyView_builder()
                    instance.new()
                    return instance
                end function`);
            });
        });


        describe('reflection file', () => {
            it('generates file', async () => {
                plugin.maestroConfig = {
                    extraValidation: {},
                    addFrameworkFiles: false,
                    mvvm: {},
                    processXMLFiles: true,
                    nodeClasses: {}
                };

                plugin.afterProgramCreate(program);
                program.setFile('source/classes.bs', `
                    class Test_1
                    end class
                `);
                program.setFile('source/namespaced-classes.bs', `
                    namespace ns
                        class NSTest_1
                        end class
                    end namespace
                `);

                program.validate();
                await builder.transpile();
                const c: string = getContents('source/roku_modules/maestro/reflection/Reflection.brs');
                const endString = `function mr_getClass(name)
    name = name.replace(".", "_")
    if false
        ? "maestro reflection"
    else if name = "Test_1"
        return Test_1
    else if name = "ns_NSTest_1"
        return ns_NSTest_1
    else
        return false
    end if
end function

function mr_getClass2(name)
    if false
    end if
end function

function mr_getClass3(name)
    if false
    end if
end function

function mr_getClass4(name)
    if false
    end if
end function

function mr_getAllXMLCompNames(name)
    return {
    }
end function`;
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(c.substring(c.length - endString.length).toString()).to.eql(endString);
            });
            it('generates file, not splitting function up when there are more than 250 if statements', async () => {
                plugin.maestroConfig = {
                    extraValidation: {},
                    addFrameworkFiles: false,
                    mvvm: {},
                    processXMLFiles: true,
                    nodeClasses: {}
                };

                plugin.afterProgramCreate(program);
                const classesText = Array.from({ length: 250 }).map((_, i) => `class Test_${i}\nend class`).join('\n');
                program.setFile('source/classes.bs', classesText);

                const nsClassesText = `
                namespace ns
                    ${Array.from({ length: 250 }).map((_, i) => `class NSTest_${i}\nend class`).join('\n')}
                end namespace
            `;
                program.setFile('source/namespaced-classes.bs', nsClassesText);

                program.validate();
                await builder.transpile();
                const c: string = getContents('source/roku_modules/maestro/reflection/Reflection.brs');
                const endString = `  else if name = "ns_NSTest_249"
        return ns_NSTest_249
    else
        return false
    end if
end function

function mr_getClass3(name)
    if false
    end if
end function

function mr_getClass4(name)
    if false
    end if
end function

function mr_getAllXMLCompNames(name)
    return {
    }
end function`;
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    c.substring(c.length - endString.length).toString()
                ).to.eql(endString);
            });

            it('generates file, splitting function up when there are 400 classes', async () => {
                plugin.maestroConfig = {
                    extraValidation: {},
                    addFrameworkFiles: false,
                    mvvm: {},
                    processXMLFiles: true,
                    nodeClasses: {}
                };

                plugin.afterProgramCreate(program);
                const classesText = Array.from({ length: 200 }).map((_, i) => `class Test_${i}\nend class`).join('\n');
                program.setFile('source/classes.bs', classesText);

                const nsClassesText = `
                namespace ns
                    ${Array.from({ length: 200 }).map((_, i) => `class NSTest_${i}\nend class`).join('\n')}
                end namespace
            `;
                program.setFile('source/namespaced-classes.bs', nsClassesText);

                program.validate();
                await builder.transpile();
                const c: string = getContents('source/roku_modules/maestro/reflection/Reflection.brs');
                const endString = `else if name = "ns_NSTest_199"
        return ns_NSTest_199
    else
        return false
    end if
end function

function mr_getClass3(name)
    if false
    end if
end function

function mr_getClass4(name)
    if false
    end if
end function

function mr_getAllXMLCompNames(name)
    return {
    }
end function`;
                expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
                expect(
                    c.substring(c.length - endString.length).toString()
                ).to.eql(endString);
            });
        });

        it('generates file, splitting function up when there are 1000 classes', async () => {
            plugin.maestroConfig = {
                extraValidation: {},
                addFrameworkFiles: false,
                mvvm: {},
                processXMLFiles: true,
                nodeClasses: {}
            };

            plugin.afterProgramCreate(program);
            const classesText = Array.from({ length: 500 }).map((_, i) => `class Test_${i}\nend class`).join('\n');
            program.setFile('source/classes.bs', classesText);

            const nsClassesText = `
                namespace ns
                    ${Array.from({ length: 500 }).map((_, i) => `class NSTest_${i}\nend class`).join('\n')}
                end namespace
            `;
            program.setFile('source/namespaced-classes.bs', nsClassesText);

            program.validate();
            await builder.transpile();
            const c: string = getContents('source/roku_modules/maestro/reflection/Reflection.brs');
            const endString = ` else if name = "ns_NSTest_496"
        return ns_NSTest_496
    else if name = "ns_NSTest_497"
        return ns_NSTest_497
    else if name = "ns_NSTest_498"
        return ns_NSTest_498
    else if name = "ns_NSTest_499"
        return ns_NSTest_499
    else
        return false
    end if
end function

function mr_getAllXMLCompNames(name)
    return {
    }
end function`;
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            expect(
                c.substring(c.length - endString.length).toString()
            ).to.eql(endString);
        });

        it('generates file, and generates xml comp types function map', async () => {
            plugin.maestroConfig = {
                extraValidation: {},
                addFrameworkFiles: false,
                mvvm: {},
                processXMLFiles: true,
                nodeClasses: {}
            };

            // Call the afterProgramCreate to initialize the plugin
            plugin.afterProgramCreate(program);

            // Set up the XML component names in the fileMap
            const allXMLComponentFiles = plugin.fileMap.allXMLComponentFiles;
            Array.from({ length: 50 }).forEach((_, i) => {
                allXMLComponentFiles[`XMLComp_${i}`] = {} as any;
            });

            plugin.afterProgramCreate(program);

            program.validate();
            await builder.transpile();
            const c: string = getContents('source/roku_modules/maestro/reflection/Reflection.brs');
            const endString = `function mr_getClass(name)
    name = name.replace(".", "_")
    if false
    end if
end function

function mr_getClass2(name)
    if false
    end if
end function

function mr_getClass3(name)
    if false
    end if
end function

function mr_getClass4(name)
    if false
    end if
end function

function mr_getAllXMLCompNames(name)
    return {
     "XMLComp_0": true
     "XMLComp_1": true
     "XMLComp_2": true
     "XMLComp_3": true
     "XMLComp_4": true
     "XMLComp_5": true
     "XMLComp_6": true
     "XMLComp_7": true
     "XMLComp_8": true
     "XMLComp_9": true
     "XMLComp_10": true
     "XMLComp_11": true
     "XMLComp_12": true
     "XMLComp_13": true
     "XMLComp_14": true
     "XMLComp_15": true
     "XMLComp_16": true
     "XMLComp_17": true
     "XMLComp_18": true
     "XMLComp_19": true
     "XMLComp_20": true
     "XMLComp_21": true
     "XMLComp_22": true
     "XMLComp_23": true
     "XMLComp_24": true
     "XMLComp_25": true
     "XMLComp_26": true
     "XMLComp_27": true
     "XMLComp_28": true
     "XMLComp_29": true
     "XMLComp_30": true
     "XMLComp_31": true
     "XMLComp_32": true
     "XMLComp_33": true
     "XMLComp_34": true
     "XMLComp_35": true
     "XMLComp_36": true
     "XMLComp_37": true
     "XMLComp_38": true
     "XMLComp_39": true
     "XMLComp_40": true
     "XMLComp_41": true
     "XMLComp_42": true
     "XMLComp_43": true
     "XMLComp_44": true
     "XMLComp_45": true
     "XMLComp_46": true
     "XMLComp_47": true
     "XMLComp_48": true
     "XMLComp_49": true
    }
end function`;
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            expect(
                c.substring(c.length - endString.length).toString()
            ).to.eql(endString);
        });
    });

    describe('Tranpsiles import processing', () => {
        it('adds build time imports', async () => {
            plugin.maestroConfig = {
                extraValidation: {},
                addFrameworkFiles: false,
                mvvm: {},
                processXMLFiles: true,
                nodeClasses: {},
                buildTimeImports: {
                    'IAuthProvider': ['pkg:/source/AuthManager.bs']
                }
            };

            plugin.afterProgramCreate(program);
            plugin.bindingProcessor.config.mvvm.insertCreateVMMethod = false;
            program.setFile('components/comp.xml', `
                <component name="mv_BaseScreen" extends="mv_BaseView" vm="myVM">
                    <interface>
                    </interface>
                </component>
            `);


            program.setFile('components/comp.bs', `
                import "build:/IAuthProvider"
            `);
            program.setFile('source/AuthManager.bs', `
                class myVM
                end class

                sub hello()
                end sub
            `);

            program.validate();
            await builder.transpile();
            expect(builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error)).to.be.empty;
            expect(
                getContents('components/comp.xml')
            ).to.eql(undent`
                <component name="mv_BaseScreen" extends="mv_BaseView">
                    <interface>
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/AuthManager.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                </component>
            `);
            expect(
                getContents('components/comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/AuthManager.bs"

                function m_createNodeVars()
                end function

                function init()
                    m_createNodeVars()
                end function
            `);
        });
    });


    describe.skip('run a local project (zp)', () => {
        it('sanity checks on parsing - only run this outside of ci', () => {
            let programBuilder = new ProgramBuilder();
            let config = {
                'rootDir': '/home/george/hope/applicaster/zapp-roku-app/src',
                'stagingFolderPath': '/home/george/hope/applicaster/zapp-roku-app/build',
                'retainStagingFolder': true,
                'createPackage': false,
                'autoImportComponentScript': true,
                'files': [
                    'manifest',
                    'source/**/*.*',
                    'components/**/*.*',
                    'images/**/*.*',
                    {
                        'src': '../external/plugins-src/**/*.*',
                        'dest': ''
                    },
                    {
                        'src': '../external/plugins-core-src/**/*.*',
                        'dest': ''
                    },
                    {
                        'src': '../external/private-emmys-src/**/*.*',
                        'dest': ''
                    },
                    {
                        'src': '../external/private-oc-src/**/*.*',
                        'dest': ''
                    },
                    {
                        'src': '!../external/plugins-src/**/*.spec.bs',
                        'dest': ''
                    },
                    {
                        'src': '!../external/plugins-core-src/**/*.spec.*',
                        'dest': ''
                    },
                    {
                        'src': '!../external/private-emmys-src/**/*.spec.*',
                        'dest': ''
                    },
                    {
                        'src': '!../external/private-oc-src/**/*.spec.*',
                        'dest': ''
                    },
                    '!**/*.spec.bs'
                ],
                'diagnosticFilters': [
                    {
                        'src': '**/roku_modules/**/*.*',
                        'codes': [
                            1107,
                            1009,
                            1001,
                            1067
                        ]
                    },
                    {
                        'src': '**/Whitelist.xml',
                        'codes': [
                            1067
                        ]
                    },
                    {
                        'src': 'components/maestro/generated/**/*.*',
                        'codes': [
                            1001
                        ]
                    },
                    1013,
                    {
                        'src': '../external/plugins-src/components/YouboraAnalytics/*.*'
                    },
                    {
                        'src': '../external/plugins-src/components/segment_analytics/*.*'
                    },
                    {
                        'src': '../external/plugins-src/source/segment_analytics/SegmentAnalytics.brs'
                    },
                    {
                        'src': '**/RALETrackerTask.*'
                    }
                ],
                'plugins': [
                    '/home/george/hope/open-source/maestro/maestro-roku-bsc-plugin/dist/plugin.js'
                ],
                'rooibos': {
                    'isRecordingCodeCoverage': false,
                    'testsFilePattern': null
                },
                'maestro': {
                    'buildTimeImports': {
                        'IAuthProvider': [
                            'pkg:/source/inplayer_auth_plugin_roku/InPlayerAuthPlugin.bs'
                        ],
                        'IEntitlementsProvider': [
                            'pkg:/source/inplayer_entitlements_plugin/InPlayerEntitlementsPlugin.bs'
                        ],
                        'IBookmarksProvider': [],
                        'IPlayerAnalytics': [],
                        'IAnalytics': [
                            'pkg:/source/google_analytics_roku/GoogleAnalyticsPlugin.bs'
                        ]
                    }
                },
                'rokuLog': {
                    'strip': false,
                    'insertPkgPath': true
                },
                'sourceMap': true
            };
            programBuilder.run(
                config
                //     {
                //     project: '/home/george/hope/applicaster/zapp-roku-app/bsconfig-test.json'
                //     // project: '/home/george/hope/open-source/maestro/swerve-app/bsconfig-test.json'
                // }
            ).catch(e => {
                console.error(e);
            });
        });
    });
    describe.skip('run a local project (s)', () => {
        it('sanity checks on parsing - only run this outside of ci', () => {
            const p = {
                'stagingFolderPath': 'build',
                'rootDir': '/home/george/hope/nba/nba-roku',
                'files': [
                    '!**/*.i8n.json',
                    'manifest',
                    'source/**/*.*',
                    'images/**/*.*',
                    'sounds/**/*.*',
                    'sounds/*.*',
                    'fonts/**/*.*',
                    'meta/**/*.*',
                    'components/**/*.*',
                    { 'src': '../src-dev/source/**/*.*', 'dest': 'source' }
                ],
                'autoImportComponentScript': true,
                'createPackage': false,
                'diagnosticFilters': [
                    {
                        'src': '**/roku_modules/**/*.*'
                    },
                    {
                        'src': '**/RALETrackerTask.*'
                    },
                    {
                        'src': '**/*spec.bs',
                        'codes': ['LINT3011']
                    },
                    {
                        'src': '**/bitmovinAnalytics/**/*.*'
                    },
                    {
                        'src': '**/bitmovinPlayer/**/*.*'
                    },
                    {
                        'src': '**/mediakind/**/*.*'
                    },
                    {
                        'src': '**/NewRelicAgent/**/*.*'
                    },
                    {
                        'src': '**/NewRelicAgent.brs'
                    }
                ],
                'plugins': [
                    '/home/george/hope/open-source/maestro/maestro-roku-bsc-plugin/dist/plugin.js',
                    '/home/george/hope/open-source/rooibos/bsc-plugin/dist/plugin.js'
                ],
                'maestro': {
                    'excludeFilters': [
                        '**/roku_modules/**/*',
                        '**/node_modules/**/*',
                        '**/rooibos/**/*',
                        '**/bitmovinAnalytics/**/*.*',
                        '**/bitmovinPlayer/**/*.*',
                        '**/mediakind/**/*.*',
                        '**/NewRelicAgent/**/*.*',
                        '**/NewRelicAgent.brs'
                    ],
                    'buildForIDE': true,
                    'extraValidation': {
                        'doExtraValidation': true,
                        'doExtraImportValidation': true
                    }
                },
                'rooibos': {
                    'isRecordingCodeCoverage': false,
                    'testsFilePattern': null
                },
                'rokuLog': {
                    'strip': false,
                    'insertPkgPath': true,
                    'removeComments': true
                },
                'logLevel': 'error',
                'retainStagingFolder': true,
                'transpileOptions': {
                    'removeParameterTypes': true
                }
            };

            let programBuilder = new ProgramBuilder();
            programBuilder.run(p as any).catch(e => {
                console.error(e);
            });
        });
        it('MV', () => {
            let config = {
                'rootDir': 'src',
                'files': [
                    'manifest',
                    'source/**/*.*',
                    'components/**/*.*'
                ],
                'autoImportComponentScript': true,
                'createPackage': false,
                'stagingFolderPath': 'build',
                'diagnosticFilters': [
                    {
                        'src': '**/roku_modules/**/*.*'
                    },
                    {
                        'src': '**/WhiteList.xml',
                        'codes': [
                            1067
                        ]
                    },
                    1120
                ],
                'emitDefinitions': true,
                'plugins': [
                    '/home/george/hope/open-source/maestro/maestro-roku-bsc-plugin/dist/plugin.js',
                    '/home/george/hope/open-source/rooibos/bsc-plugin/dist/plugin.js'
                ],
                'rooibos': {
                    'isRecordingCodeCoverage': false,
                    'testsFilePattern': null,
                    'tags': [
                        '!integration',
                        '!deprecated',
                        '!fixme'
                    ],
                    'showOnlyFailures': true,
                    'catchCrashes': true,
                    'lineWidth': 70
                },
                'rokuLog': {
                    'strip': false,
                    'insertPkgPath': true
                },
                'sourceMap': true
            };
            let programBuilder = new ProgramBuilder();
            programBuilder.run(config as any).catch(e => {
                console.error(e);
            });

        });
    });


    describe('auto inject m into namespace function call support', () => {
        beforeEach(() => {
            plugin.maestroConfig.updateAsFunctionCalls = true;
        });

        it('does nothing if the function is not marked with @injectLocalM ', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace test.ns
                    function nsFunc(name, mTarget = invalid)
                    end function
                end namespace
                function main()
                    a = test.ns.nsFunc("hello")
                    print test.ns.nsFunc("hello")
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function test_ns_nsFunc(name, mTarget = invalid)
                end function

                function main()
                    a = test_ns_nsFunc("hello")
                    print test_ns_nsFunc("hello")
                end function
            `);
        });

        it('does nothing if the function is @injectLocalM; but all args are present', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace test.ns
                    @injectLocalM
                    function nsFunc(name, mTarget = invalid)
                    end function
                end namespace
                function main()
                    a = test.ns.nsFunc("hello", {})
                    print test.ns.nsFunc("hello", {})
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function test_ns_nsFunc(name, mTarget = invalid)
                end function

                function main()
                    a = test_ns_nsFunc("hello", {})
                    print test_ns_nsFunc("hello", {})
                end function
            `);
        });

        it('injects m, @injectLocalM is present', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace test.ns
                    @injectLocalM
                    function nsFunc(name, mTarget = invalid)
                    end function
                end namespace
                function main()
                    a = test.ns.nsFunc("hello")
                    print test.ns.nsFunc("hello")
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function test_ns_nsFunc(name, mTarget = invalid)
                end function

                function main()
                    a = test_ns_nsFunc("hello", m)
                    print test_ns_nsFunc("hello", m)
                end function
            `);
        });

        it('adds default values, if function has more params', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace test.ns
                    @injectLocalM
                    function nsFunc(name, arg1 = "mark", arg2 = invalid, arg3 = [], arg4 = 123, mTarget = invalid)
                    end function
                end namespace
                function main()
                    a = test.ns.nsFunc("oh hi")
                    print test.ns.nsFunc("oh hi")
                    a = test.ns.nsFunc("oh hi", "lisa")
                    print test.ns.nsFunc("oh hi", "lisa")
                    print test.ns.nsFunc("oh hi", "lisa", ["first"])
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function test_ns_nsFunc(name, arg1 = "mark", arg2 = invalid, arg3 = [], arg4 = 123, mTarget = invalid)
                end function

                function main()
                    a = test_ns_nsFunc("oh hi", "mark", invalid, [], 123, m)
                    print test_ns_nsFunc("oh hi", "mark", invalid, [], 123, m)
                    a = test_ns_nsFunc("oh hi", "lisa", invalid, [], 123, m)
                    print test_ns_nsFunc("oh hi", "lisa", invalid, [], 123, m)
                    print test_ns_nsFunc("oh hi", "lisa", [
                        "first"
                    ], [], 123, m)
                end function
            `);
        });
        it('works for function expression calls', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace test.ns
                    @injectLocalM
                    function nsFunc(name, arg1 = "mark", arg2 = invalid, arg3 = [], arg4 = 123, mTarget = invalid)
                    end function
                    function printThing(text)
                    end function
                end namespace
                function main()
                    a = m.toStr(test.ns.nsFunc("oh hi"))
                    print m.toStr(test.ns.nsFunc("oh hi"))
                    test.ns.printThing(test.ns.nsFunc("oh hi"))
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function test_ns_nsFunc(name, arg1 = "mark", arg2 = invalid, arg3 = [], arg4 = 123, mTarget = invalid)
                end function

                function test_ns_printThing(text)
                end function

                function main()
                    a = m.toStr(test_ns_nsFunc("oh hi", "mark", invalid, [], 123, m))
                    print m.toStr(test_ns_nsFunc("oh hi", "mark", invalid, [], 123, m))
                    test_ns_printThing(test_ns_nsFunc("oh hi", "mark", invalid, [], 123, m))
                end function
            `);
        });
    });
    describe('as support', () => {
        beforeEach(() => {
            plugin.maestroConfig.updateAsFunctionCalls = true;
        });

        it('converts as calls in regular functions into mc_getXXX', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    m.expectOnce(asAA(data.Schedules[0].Productions[0]))
                    print asAA(data.Schedules[0].Productions[0])
                    formatJson(asAA(json.user))
                    print(asString(json.user.name, "default name"))
                    if asBoolean(json.user.favorites[0].isActive)
                        print mc_getInteger(json, "age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                    end if
                    print m.items.getValue(asArray(items, ["none"]))
                    print m.items.show(asNode(items[0].item))
                    print m.items.show(asNode(items[0].item))
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function notInClass()
                    m.expectOnce(mc_getAA(data, "Schedules.0.Productions.0"))
                    print mc_getAA(data, "Schedules.0.Productions.0")
                    formatJson(mc_getAA(json, "user"))
                    print (mc_getString(json, "user.name", "default name"))
                    if mc_getBoolean(json, "user.favorites.0.isActive")
                        print mc_getInteger(json, "age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                    end if
                    print m.items.getValue(mc_getArray(items, invalid, [
                        "none"
                    ]))
                    print m.items.show(mc_getNode(items, "0.item"))
                    print m.items.show(mc_getNode(items, "0.item"))
                end function
            `);
        });

        it('supports dereferencing of variables', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    index
                    a = asAA(data.Schedules[index].Productions[m.index]))
                end function
            `);
            program.validate();
            await builder.transpile();

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
            function notInClass()
                a = mc_getAA(data, "Schedules." + rokucommunity_bslib_toString(index) + ".Productions." + rokucommunity_bslib_toString(m.index) + "")
            end function`);
        });

        it('converts asNode to mc_getAny, when transpileAsNodeAsAny is present', async () => {
            plugin.afterProgramCreate(program);
            plugin.maestroConfig.transpileAsNodeAsAny = true;
            program.setFile('source/comp.bs', `
                function notInClass()
                    m.expectOnce(asAA(data.Schedules[0].Productions[0]))
                    print asNode(data.Schedules[0].Productions[0])
                    formatJson(asAA(json.user))
                    print(asString(json.user.name, "default name"))
                    if asBoolean(json.user.favorites[0].isActive)
                        print asInteger(json.age[0].time[thing].other["this"])
                    end if
                    print m.items.getValue(asArray(items, ["none"]))
                    print m.items.show(asNode(items[0].item))
                    print m.items.show(asNode(items[0].item))
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function notInClass()
                    m.expectOnce(mc_getAA(data, "Schedules.0.Productions.0"))
                    print mc_getAny(data, "Schedules.0.Productions.0")
                    formatJson(mc_getAA(json, "user"))
                    print (mc_getString(json, "user.name", "default name"))
                    if mc_getBoolean(json, "user.favorites.0.isActive")
                        print mc_getInteger(json, "age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                    end if
                    print m.items.getValue(mc_getArray(items, invalid, [
                        "none"
                    ]))
                    print m.items.show(mc_getAny(items, "0.item"))
                    print m.items.show(mc_getAny(items, "0.item"))
                end function
            `);
        });

        it('ignores asXXX calls in that do not start with as_XXX', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    formatJson(fw_asAA(json.user))
                    print(fw_asString(json.user.name, "default name"))
                    if asBoolean(json.user.favorites[0].isActive)
                        print fw_asInteger(json.age[0].time[thing].other["this"])
                    end if
                    print m.items.getValue(fw_asArray(items, ["none"]))
                    print m.items.show(fw_asNode(items[0].item))
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function notInClass()
                    formatJson(fw_asAA(json.user))
                    print (fw_asString(json.user.name, "default name"))
                    if mc_getBoolean(json, "user.favorites.0.isActive")
                        print fw_asInteger(json.age[0].time[thing].other["this"])
                    end if
                    print m.items.getValue(fw_asArray(items, [
                        "none"
                    ]))
                    print m.items.show(fw_asNode(items[0].item))
                end function
            `);
        });

        it('fails validations if a method invocation is present in an as call', () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    print(asString(json.user.getValue().name, "default name"))
                    formatJson(asAA(json.getName()))
                    if asBoolean(json.user.getfavorites().isActive)
                        print asInteger(json.age[0].time[thing].get().other["this"])
                    end if
                end function
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 1001);
            expect(d).to.have.lengthOf(4);
            expect(d[0].code).to.equal('MSTO1058');
            expect(d[0].message).to.equal('Cannot call function inside an as expression. Function called: "getValue"');
            expect(d[1].code).to.equal('MSTO1058');
            expect(d[1].message).to.equal('Cannot call function inside an as expression. Function called: "getName"');
            expect(d[2].code).to.equal('MSTO1058');
            expect(d[2].message).to.equal('Cannot call function inside an as expression. Function called: "getfavorites"');
            expect(d[3].code).to.equal('MSTO1058');
            expect(d[3].message).to.equal('Cannot call function inside an as expression. Function called: "get"');
        });

        it('fails validations if a callfunc invocation is present in an as call', () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    print(asString(json.user@.getValue().name, "default name"))
                    formatJson(asAA(json@.getName()))
                    if asBoolean(json.user@.getfavorites().isActive)
                        print asInteger(json.age[0].time[thing]@.get().other["this"])
                    end if
                end function
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 1001);
            expect(d).to.have.lengthOf(4);
            expect(d[0].code).to.equal('MSTO1058');
            expect(d[0].message).to.equal('Cannot call function inside an as expression. Function called: "getValue"');
            expect(d[1].code).to.equal('MSTO1058');
            expect(d[1].message).to.equal('Cannot call function inside an as expression. Function called: "getName"');
            expect(d[2].code).to.equal('MSTO1058');
            expect(d[2].message).to.equal('Cannot call function inside an as expression. Function called: "getfavorites"');
            expect(d[3].code).to.equal('MSTO1058');
            expect(d[3].message).to.equal('Cannot call function inside an as expression. Function called: "get"');
        });

        it('converts as calls in namespace functions', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                namespace ns
                    function inNAmespace()
                        formatJson(asAA(json.user))
                        if asBoolean(json.user.favorites[0].isActive)
                            print asInteger(json.age[0].time[thing].other["this"])
                        end if
                        print m.items.getValue(asArray(items))
                        print m.items.show(asNode(items[0].item))
                    end function
                end namespace
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function ns_inNAmespace()
                    formatJson(mc_getAA(json, "user"))
                    if mc_getBoolean(json, "user.favorites.0.isActive")
                        print mc_getInteger(json, "age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                    end if
                    print m.items.getValue(mc_getArray(items, invalid))
                    print m.items.show(mc_getNode(items, "0.item"))
                end function
            `);
        });

        it('converts as calls in class functions', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        formatJson(asAA(m.json.user))
                        if asBoolean(m.json.user.favorites[0].isActive)
                            print mc_getInteger(m, "json.age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                        end if
                        print m.items.getValue(asArray(items))
                        print m.items.show(asNode(items[0].item))
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                    end sub
                    instance.classMethod = function()
                        formatJson(mc_getAA(m, "json.user"))
                        if mc_getBoolean(m, "json.user.favorites.0.isActive")
                            print mc_getInteger(m, "json.age.0.time." + rokucommunity_bslib_toString(thing) + ".other.this")
                        end if
                        print m.items.getValue(mc_getArray(items, invalid))
                        print m.items.show(mc_getNode(items, "0.item"))
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('supports simple types', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    print asAA(data)
                    print asAA(data, {id:"default"})
                    formatJson(asAA(json))
                    print(asString(name))
                    print(asString(name, "default name"))
                    if asBoolean(isActive)
                        print asInteger(numSeconds, -1)
                        print asNumber(numSeconds, -1)
                        print asLong(numSeconds, -1)
                    end if
                    print m.items.getValue(asArray(items))
                    print m.items.show(asArray(items, ["first]))
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
            function notInClass()
                print mc_getAA(data, invalid)
                print mc_getAA(data, invalid, {
                    id: "default"
                })
                formatJson(mc_getAA(json, invalid))
                print (mc_getString(name, invalid))
                print (mc_getString(name, invalid, "default name"))
                if mc_getBoolean(isActive, invalid)
                    print mc_getInteger(numSeconds, invalid, - 1)
                    print mc_getNumber(numSeconds, invalid, - 1)
                    print mc_getLong(numSeconds, invalid, - 1)
                end if
                print m.items.getValue(mc_getArray(items, invalid))
            end function
            `);
        });
    });

    describe('observe substitution support', () => {
        beforeEach(() => {
            plugin.maestroConfig.updateAsFunctionCalls = true;
            plugin.maestroConfig.updateObserveCalls = true;
        });

        it('does nothing outside of a class', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                function notInClass()
                    m.observe(node.field, m.callbackFunction)
                    m.observe(m.node.field, m.callbackFunction)
                    m.observe(m.nodes[0].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function notInClass()
                    m.observe(node.field, m.callbackFunction)
                    m.observe(m.node.field, m.callbackFunction)
                    m.observe(m.nodes[0].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                end function
            `);
        });

        it('does not update observeNodeField', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    function notInClass()
                        m.observeNodeField(node, "field", m.callbackFunction)
                        m.observeNodeField(m.node, "field", m.callbackFunction)
                        m.observeNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.__classname = "Comp"
                    end sub
                    instance.notInClass = function()
                        m.observeNodeField(node, "field", m.callbackFunction)
                        m.observeNodeField(m.node, "field", m.callbackFunction)
                        m.observeNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('fails validations if field name is not present', () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(m.node, m.callbackFunction)
                        m.observe(node, m.callbackFunction)
                        m.observe(m.nodes[0], m.callbackFunction)
                        m.observe(m.nodes["indexed"], m.callbackFunction)
                        m.observe(m.validNode.chained[0].invalidCall(), m.callbackFunction)
                        m.observe(node.invalidCall(), m.callbackFunction)
                        m.unobserve(m.node.field, m.callbackFunction)
                        m.unobserve(m.nodes[0].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(node.invalidCall(), m.callbackFunction)
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(6);
            expect(d[0].code).to.equal('MSTO1061');
            expect(d[1].code).to.equal('MSTO1059');
            expect(d[2].code).to.equal('MSTO1059');
            expect(d[3].code).to.equal('MSTO1059');
            expect(d[4].code).to.equal('MSTO1059');
            expect(d[5].code).to.equal('MSTO1059');
        });

        it('gives diagnostics when observe function does not exist', () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = true;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
            class Comp
            private json
            function classMethod()
            m.observe(node.field, m.callbackFunction)
            end function
            end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(1);
            expect(d[0].code).to.equal('MSTO1062');
        });
        it('gives diagnostics when observe function does takes wrong number of params - no param function', () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = true;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(node.field, m.callbackFunction)
                        m.observe(node.field, m.callbackFunction, "both")
                        m.observe(node.field, m.callbackFunction, "node")
                        m.observe(node.field, m.callbackFunction, "value")
                    end function
                    function callbackFunction()
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(4);
            expect(d[0].code).to.equal('MSTO1063');
            expect(d[1].code).to.equal('MSTO1063');
            expect(d[2].code).to.equal('MSTO1063');
            expect(d[3].code).to.equal('MSTO1063');
        });
        it('gives diagnostics when observe function does takes wrong number of params - 1 param function', () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = true;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(node.field, m.callbackFunction)
                        m.observe(node.field, m.callbackFunction, "both")
                        m.observe(node.field, m.callbackFunction, "node")
                        m.observe(node.field, m.callbackFunction, "value")
                    end function
                    function callbackFunction(value)
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(1);
            expect(d[0].code).to.equal('MSTO1063');
        });
        it('gives diagnostics when observe function does takes wrong number of params - 2 param function', () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = true;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(node.field, m.callbackFunction)
                        m.observe(node.field, m.callbackFunction, "both")
                        m.observe(node.field, m.callbackFunction, "node")
                        m.observe(node.field, m.callbackFunction, "value")
                    end function
                    function callbackFunction(value, node)
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(3);
            expect(d[0].code).to.equal('MSTO1063');
            expect(d[0].code).to.equal('MSTO1063');
            expect(d[0].code).to.equal('MSTO1063');
        });


        it('converts observe calls in class functions when validations are enabled', async () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = true;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(node.field, m.callbackFunction)
                        m.observe(m.node.field, m.callbackFunction)
                        m.observe(m.nodes[0].field, m.callbackFunction)
                        m.observe(m.nodes["indexed"].field, m.callbackFunction)
                        m.observe(m.nodes["indexed"].field, m.callbackFunction)
                        m.observe(getNode("").field, m.callbackFunction)
                        m.observe(m.getNode().field, m.callbackFunction)
                        m.observe(m.getNode("id").field, m.callbackFunction)
                        m.observe(getNode("id").field, m.callbackFunction)
                        m.unobserve(node.field, m.callbackFunction)
                        m.unobserve(m.node.field, m.callbackFunction)
                        m.unobserve(m.nodes[0].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(m.getNode().field, m.callbackFunction)
                        m.unobserve(m.getNode("id").field, m.callbackFunction)
                        m.unobserve(getNode("id").field, m.callbackFunction)
                    end function
                    function callbackFunction(value)
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(0);

            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                    end sub
                    instance.classMethod = function()
                        m.observeNodeField(node, "field", m.callbackFunction)
                        m.observeNodeField(m.node, "field", m.callbackFunction)
                        m.observeNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(getNode(""), "field", m.callbackFunction)
                        m.observeNodeField(m.getNode(), "field", m.callbackFunction)
                        m.observeNodeField(m.getNode("id"), "field", m.callbackFunction)
                        m.observeNodeField(getNode("id"), "field", m.callbackFunction)
                        m.unobserveNodeField(node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.getNode(), "field", m.callbackFunction)
                        m.unobserveNodeField(m.getNode("id"), "field", m.callbackFunction)
                        m.unobserveNodeField(getNode("id"), "field", m.callbackFunction)
                    end function
                    instance.callbackFunction = function(value)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('converts observe calls in class functions', async () => {
            plugin.maestroConfig.extraValidation.doExtraValidation = false;
            plugin.maestroConfig.extraValidation.doExtraImportValidation = false;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    private json
                    function classMethod()
                        m.observe(node.field, m.callbackFunction)
                        m.observe(m.node.field, m.callbackFunction)
                        m.observe(m.nodes[0].field, m.callbackFunction)
                        m.observe(m.nodes["indexed"].field, m.callbackFunction)
                        m.observe(m.nodes["indexed"].field, m.callbackFunction)
                        m.observe(getNode("").field, m.callbackFunction)
                        m.observe(m.getNode().field, m.callbackFunction)
                        m.observe(m.getNode("id").field, m.callbackFunction)
                        m.observe(getNode("id").field, m.callbackFunction)
                        m.unobserve(node.field, m.callbackFunction)
                        m.unobserve(m.node.field, m.callbackFunction)
                        m.unobserve(m.nodes[0].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(m.nodes["indexed"].field, m.callbackFunction)
                        m.unobserve(m.getNode().field, m.callbackFunction)
                        m.unobserve(m.getNode("id").field, m.callbackFunction)
                        m.unobserve(getNode("id").field, m.callbackFunction)
                    end function
                end class
            `);
            program.validate();
            let d = program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1040' && d.code !== 1001);
            expect(d).to.have.lengthOf(0);

            await builder.transpile();
            //ignore diagnostics - need to import core
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                    end sub
                    instance.classMethod = function()
                        m.observeNodeField(node, "field", m.callbackFunction)
                        m.observeNodeField(m.node, "field", m.callbackFunction)
                        m.observeNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.observeNodeField(getNode(""), "field", m.callbackFunction)
                        m.observeNodeField(m.getNode(), "field", m.callbackFunction)
                        m.observeNodeField(m.getNode("id"), "field", m.callbackFunction)
                        m.observeNodeField(getNode("id"), "field", m.callbackFunction)
                        m.unobserveNodeField(node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.node, "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes[0], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.nodes["indexed"], "field", m.callbackFunction)
                        m.unobserveNodeField(m.getNode(), "field", m.callbackFunction)
                        m.unobserveNodeField(m.getNode("id"), "field", m.callbackFunction)
                        m.unobserveNodeField(getNode("id"), "field", m.callbackFunction)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });
    });

    //
    describe('notification substitution support', () => {
        beforeEach(() => {
            plugin.maestroConfig.updateAsFunctionCalls = true;
            plugin.maestroConfig.updateObserveCalls = true;
            plugin.maestroConfig.allowNotificationAnnotations = true;
        });

        it('does nothing outside of a class', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
            @onNotification("test")
            function notInClass()
                    m.observe(node.field, m.callbackFunction)
                    m.observe(m.node.field, m.callbackFunction)
                    m.observe(m.nodes[0].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                end function
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function notInClass()
                    m.observe(node.field, m.callbackFunction)
                    m.observe(m.node.field, m.callbackFunction)
                    m.observe(m.nodes[0].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                    m.observe(m.nodes["indexed"].field, m.callbackFunction)
                end function
            `);
        });

        it('fails validation if onNotification annotation is added on a method class that is not a node', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                class Comp
                    function initialize()
                    end function
                    private json
                    @onNotification("test")
                    function classMethod(arg1 as mc.notification)
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 1044);
            expect(d[0].code).to.equal('MSTO1071');
        });
        it('fails validation if onNotification annotation are disabled', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = false;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    function initialize()
                    end function
                    private json
                    @onNotification("test")
                    function classMethod(arg1 as mc.notification)
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 1044);
            expect(d[0].code).to.equal('MSTO1068');
        });

        it('fails validation if onNotification annotation is set on a method with no parameters', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    function initialize()
                    end function
                    private json
                    @onNotification("test")
                    function classMethod()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1069');
        });

        it('fails validation if onNotification annotation is set on a method with more than one parameters', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    function initialize()
                    end function
                    private json
                    @onNotification("test")
                    function classMethod(arg1 as dynamic, arg2 as dynamic)
                    end function
                end class
            `);


            program.validate();
            await builder.transpile();
            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1069');
        });

        it('fails validation if onNotification annotation is set on a method with a parameter that is not mc.notification type', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    private json
                    @onNotification("test")
                    function classMethod(arg1 as dynamic)
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1069');
        });

        it('converts notification annotations in observe notification calls in class initialize method if it exists', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    private json
                    function initialize()
                    end function
                    @onNotification("test")
                    function classMethod(notification as mc.notification)
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core
            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <function name="initialize" />
                        <function name="classMethod" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function

                function initialize(dummy = invalid)
                    return m.initialize()
                end function

                function classMethod(notification = invalid)
                    return m.classMethod(notification)
                end function
            `);
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                    end sub
                    instance.initialize = function()
                        m.observeNotification("test", m.classMethod)
                    end function
                    instance.classMethod = function(notification)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('it fails if notification annotation is set on contructor', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    private json
                    @onNotification("test")
                    sub new()
                    end sub
                    function classMethod(notification as mc.notification)
                    end function
                end class
            `);

            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core

            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 1044);
            expect(d[0].code).to.equal('MSTO1070');
            expect(
                getContents('components/maestro/generated/Comp.xml')
            ).to.eql(undent`
                <?xml version="1.0" encoding="UTF-8" ?>
                <component name="Comp" extends="Group">
                    <interface>
                        <function name="classMethod" />
                    </interface>
                    <script type="text/brightscript" uri="pkg:/components/maestro/generated/Comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/comp.brs" />
                    <script type="text/brightscript" uri="pkg:/source/bslib.brs" />
                    <children />
                </component>
            `);

            expect(
                getContents('components/maestro/generated/Comp.brs')
            ).to.eql(undent`
                'import "pkg:/source/comp.bs"

                function init()
                    instance = __Comp_builder()
                    instance.delete("top")
                    instance.delete("global")
                    top = m.top
                    m.append(instance)
                    m.__isVMCreated = true
                    m.new()
                    m.top = top
                    m_wireUpObservers()
                end function

                function m_wireUpObservers()
                end function

                function __m_setTopField(field, value)
                    if m.top.doesExist(field)
                        m.top[field] = value
                    end if
                    return value
                end function

                function classMethod(notification = invalid)
                    return m.classMethod(notification)
                end function
            `);
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                    end sub
                    instance.classMethod = function(notification)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });

        it('converts notification annotations in observe notification calls in class constructor if initialize method is missing', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    private json
                    sub new()
                    end sub
                    @onNotification("test")
                    function classMethod(notification as mc.notification)
                    end function
                end class
            `);

            program.validate();
            await builder.transpile();
            //ignore diagnostics - need to import core
            expect(
                getContents('source/comp.brs')
            ).to.eql(undent`
                function __Comp_builder()
                    instance = {}
                    instance.new = sub()
                        m.json = invalid
                        m.__classname = "Comp"
                        m.observeNotification("test", m.classMethod)
                    end sub
                    instance.classMethod = function(notification)
                    end function
                    return instance
                end function
                function Comp()
                    instance = __Comp_builder()
                    instance.new()
                    return instance
                end function
            `);
        });
    });

    //
    describe('get config', () => {
        it('it uses default annotations', () => {
            plugin.afterProgramCreate(program);
            expect(plugin.defaultAnnotations).to.eql(new Set([
                'todo',
                'rootonly',
                'fixme',
                'deprecated',
                'node',
                'observerswaitinitialize',
                'observefield',
                'onnotification',
                'task',
                'inject',
                'alwaysnotify',
                'debounce',
                'observer',
                'usesetfield',
                'strict',
                'nocode',
                'lazy',
                'injectclass',
                'injectlocalm',
                'createclass',
                'sync',
                'none',
                'testsuite',
                'describe',
                'suite',
                'it',
                'ignore',
                'solo',
                'nodetest',
                'setup',
                'teardown',
                'beforeeach',
                'aftereach',
                'params',
                'ignoreparams',
                'soloparams',
                'async',
                'tags',
                'nocatch',
                'noearlyexit',
                'custom1',
                'customtest2'
            ]));
            expect(plugin.maestroConfig.validateAnnotations).to.be.true;
        });
    });

    describe('annotation validation', () => {
        it('does not report known annotations', async () => {
            plugin.afterProgramCreate(program);

            //NOTE - we want to have examples of..
            //annotation on class
            //annotation on method
            //annotation IN code block
            //annotation on namespaced method.
            program.setFile('source/VM.bs', `
                class VM
                    'fields
                    @inject("Entitlements")
                    public fieldA
                    @injectClass("mc.collections.FieldMapper")
                    public fieldB

                    @observer("something")
                    @debounce
                    public fieldC
               end class

               namespace mc.collections
                'class
                @node("something")
                class FieldMapper
                    function test()
                        'code inside block
                        @TODO update this
                        ? "hello"
                    end function
                end class

                'namespace function
                @injectLocalM
                function functionTest(mTarget as dynamic)
                end function
               end namespace

            `);
            program.validate();
            await builder.transpile();

            program.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error && d.code !== 'MSTO1065');
        });

        it('does not report errors for custom annotations', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/VM.bs', `
                class VM
                    @custom1
                    public fieldA
                    @customTest2("mc.collections.FieldMapper")
                    public fieldB
               end class
               namespace mc.collections
                class FieldMapper
                end class
               end namespace
            `);
            program.validate();
            await builder.transpile();
            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.be.empty;
        });

        it('reports errors for unknown annotations', async () => {
            plugin.afterProgramCreate(program);
            program.setFile('source/VM.bs', `
                class VM
                    @notKnown1
                    public fieldA
                    @notknown2("mc.collections.FieldMapper")
                    public fieldB
               end class
               namespace mc.collections
                class FieldMapper
                end class
               end namespace
            `);
            program.validate();
            await builder.transpile();

            let diagnostics = program.getDiagnostics();
            expect(diagnostics).to.have.lengthOf(4);
            checkDiagnostic(diagnostics[0], 1065, 2);
            checkDiagnostic(diagnostics[1], 1065, 4);
        });

        it('fails validations if notification name is not present', async () => {
            plugin.afterProgramCreate(program);
            plugin.maestroConfig.allowNotificationAnnotations = true;
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    private json
                    @onNotification()
                    function classMethod()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //     //ignore diagnostics - need to import core

            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1066');
        });

        it('fails validations if notification annotation is not set on a method', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = true;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
                @node("Comp", "Group")
                class Comp
                    @onNotification("test")
                    private json
                    function classMethod()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //     //ignore diagnostics - need to import core

            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1067');
        });

        it('fails validations if notification annotation is disabled', async () => {
            plugin.maestroConfig.allowNotificationAnnotations = false;
            plugin.afterProgramCreate(program);
            program.setFile('source/comp.bs', `
            @node("Comp", "Group")
                class Comp
                    private json
                    @onNotification("test")
                    function classMethod()
                    end function
                end class
            `);
            program.validate();
            await builder.transpile();
            //     //ignore diagnostics - need to import core

            let d = builder.getDiagnostics().filter((d) => d.severity === DiagnosticSeverity.Error);
            expect(d[0].code).to.equal('MSTO1068');
        });
    });

});

function getContents(filename: string) {
    let name = path.join(_stagingFolderPath, filename);
    let contents = fsExtra.readFileSync(name).toString();
    contents = undent(contents);
    return contents.trim();
}

function checkDiagnostic(d: BsDiagnostic, expectedCode: number, line?: number) {
    expect(d.code).is.equal(`MSTO${expectedCode}`);
    if (line) {
        expect(d.range.start.line).is.equal(line);
    }
}
