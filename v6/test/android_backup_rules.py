#!/usr/bin/env python3
"""Static Android backup-rule regression, not an Android build or device test.

Each Android storage domain is checked independently: the framework can scan
file, database and shared-preference domains separately from their parent root.
"""
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
RES = ROOT / 'android/app/src/main/res/xml'
NS = '{http://schemas.android.com/apk/res/android}'
DOMAINS = {'root', 'file', 'database', 'sharedpref', 'device_root',
           'device_file', 'device_database', 'device_sharedpref', 'external'}


def check_excludes(section):
    assert section.attrib == {}, 'unexpected section attributes'
    assert len(section) == len(DOMAINS), 'unexpected count or missing exclusion'
    actual = []
    for item in section:
        assert item.tag == 'exclude' and len(item) == 0, 'only direct excludes are allowed'
        assert set(item.attrib) == {'domain', 'path'}, 'unexpected exclude attributes'
        assert item.attrib['path'] == '.', 'root exclusion must use path dot'
        actual.append(item.attrib['domain'])
    assert len(set(actual)) == len(actual) and set(actual) == DOMAINS, 'every domain must be excluded exactly once'


def validate(legacy_text, extraction_text, manifest_text):
    manifest = ET.fromstring(manifest_text)
    app = manifest.find('application')
    assert app is not None, 'application missing'
    assert app.get(NS + 'allowBackup') == 'false'
    assert app.get(NS + 'fullBackupContent') == '@xml/backup_rules'
    assert app.get(NS + 'dataExtractionRules') == '@xml/data_extraction_rules'
    legacy = ET.fromstring(legacy_text)
    assert legacy.tag == 'full-backup-content'
    check_excludes(legacy)
    modern = ET.fromstring(extraction_text)
    assert modern.tag == 'data-extraction-rules' and modern.attrib == {}
    assert len(modern) == 2 and {x.tag for x in modern} == {'cloud-backup', 'device-transfer'}
    for section in modern:
        check_excludes(section)


def must_fail(legacy, modern, manifest):
    try:
        validate(legacy, modern, manifest)
    except (AssertionError, ET.ParseError):
        return
    raise AssertionError('negative control unexpectedly accepted')


def main():
    legacy = (RES / 'backup_rules.xml').read_text(encoding='utf-8')
    modern = (RES / 'data_extraction_rules.xml').read_text(encoding='utf-8')
    manifest = (ROOT / 'android/app/src/main/AndroidManifest.xml').read_text(encoding='utf-8')
    validate(legacy, modern, manifest)
    for domain in DOMAINS:
        fragment = f'<exclude domain="{domain}" path="." />'
        assert legacy.count(fragment) == 1 and modern.count(fragment) == 2
        must_fail(legacy.replace(fragment, '', 1), modern, manifest)
        must_fail(legacy, modern.replace(fragment, '', 1), manifest)
        index = modern.rfind(fragment)
        must_fail(legacy, modern[:index] + modern[index:].replace(fragment, '', 1), manifest)
    must_fail(legacy, modern, manifest.replace('@xml/data_extraction_rules', '@xml/other'))
    must_fail(legacy, modern.replace('<cloud-backup>', '<cloud-backup><include domain="root" path="."/>'), manifest)
    must_fail(legacy.replace('</full-backup-content>', ''), modern, manifest)
    print('Android backup XML: all nine domains explicit in both policies; 30 negative controls fail closed. Static only; device behavior unverified.')


if __name__ == '__main__':
    main()
