# metadata-extractor creates EXIF directories with Class.newInstance(). R8 cannot see those calls and removes
# the constructors, so every photo with EXIF fails to parse. Upstream ships no rules of its own.
-keepclassmembers class * extends com.drew.metadata.Directory { <init>(); }
