#import <CoreImage/CoreImage.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>

static NSString *readImage(NSData *data, bool qr, bool *success) API_AVAILABLE(macos(11.0)) {
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return @"无法读取图片，请检查格式";
    NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
    NSInteger width = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] integerValue];
    NSInteger height = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] integerValue];
    if (width <= 0 || height <= 0 || width > 40000000 / height) {
        CFRelease(source);
        return @"图片尺寸无效或超过 4000 万像素";
    }

    // Apply EXIF orientation and bound the decoded working image before handing it to Vision.
    NSDictionary *options = @{
        (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @4096
    };
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
    CFRelease(source);
    if (!image) return @"无法解码图片，请检查文件是否完整";
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
    CGImageRelease(image);

    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    if (qr) {
        VNDetectBarcodesRequest *request = [VNDetectBarcodesRequest new];
        request.symbologies = @[VNBarcodeSymbologyQR];
        if (![handler performRequests:@[request] error:nil]) return @"二维码识别失败，请重试";
        for (VNBarcodeObservation *item in request.results) {
            if (item.payloadStringValue.length) [lines addObject:item.payloadStringValue];
        }
        if (!lines.count) return @"没有找到可读的二维码，请确保二维码清晰、完整";
    } else {
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
        if (![handler performRequests:@[request] error:nil]) return @"文字识别失败，请重试";
        for (VNRecognizedTextObservation *item in request.results) {
            NSString *line = [item topCandidates:1].firstObject.string;
            if (line.length) [lines addObject:line];
        }
        if (!lines.count) return @"没有识别到文字，请选择更清晰的图片";
    }
    *success = true;
    return [lines componentsJoinedByString:@"\n"];
}

CFDataRef fangcun_read_image(CFDataRef image, bool qr, bool *success) {
    @autoreleasepool {
        @try {
            NSString *text;
            if (@available(macOS 11.0, *)) {
                text = readImage((__bridge NSData *)image, qr, success);
            } else {
                text = @"本机图片识别需要 macOS 11 或更高版本";
            }
            return (__bridge_retained CFDataRef)[text dataUsingEncoding:NSUTF8StringEncoding];
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}

CFDataRef fangcun_generate_qr(CFDataRef payload) {
    @autoreleasepool {
        @try {
            CIFilter *filter = [CIFilter filterWithName:@"CIQRCodeGenerator"];
            [filter setValue:(__bridge NSData *)payload forKey:@"inputMessage"];
            [filter setValue:@"M" forKey:@"inputCorrectionLevel"];
            CIImage *code = filter.outputImage;
            if (!code || CGRectIsEmpty(code.extent)) return NULL;

            // Leave a quiet zone and scale by an integer to keep module boundaries sharp.
            CIImage *white = [CIImage imageWithColor:[CIColor colorWithRed:1 green:1 blue:1]];
            CIImage *padded = [[code imageByCompositingOverImage:white]
                imageByCroppingToRect:CGRectInset(code.extent, -4, -4)];
            CGFloat scale = ceil(640.0 / padded.extent.size.width);
            CIImage *scaled = [[padded imageBySamplingNearest]
                imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
            CIContext *context = [CIContext contextWithOptions:@{ kCIContextUseSoftwareRenderer: @YES }];
            CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
            NSData *png = [context PNGRepresentationOfImage:scaled format:kCIFormatRGBA8
                                                 colorSpace:colorSpace options:@{}];
            CGColorSpaceRelease(colorSpace);
            return (__bridge_retained CFDataRef)png;
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}
