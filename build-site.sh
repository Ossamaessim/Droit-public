#!/bin/sh
# ينشر ملفات الواجهة فقط (قائمة سماح): لا SQL ولا تقارير ولا PDF
set -e; rm -rf _site; mkdir -p _site/vendor
cp ./*.html ./*.js ./*.css manifest.json ./*.png _site/; cp vendor/* _site/vendor/
